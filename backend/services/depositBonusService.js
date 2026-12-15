const mongoose = require("mongoose");

const Wallet = require("../models/Wallet");

/*
 * Deposit bonus: an extra % added to every verified deposit, edited from
 * Admin -> Settings. OFF until an admin turns it on.
 *
 * The bonus is stored on the deposit's own wallet transaction (bonusAmount,
 * bonusPct) and added to the balance in the same atomic update as the deposit,
 * so a repeated webhook can never pay it twice. `amount` stays the real money
 * received, so deposit totals never include bonuses.
 *
 * Stored as its own app_settings document because platformSettingsService
 * replaces its whole value on every Save.
 */
const SETTINGS_KEY = "deposit.bonus";
const CACHE_TTL_MS = 15 * 1000;
const DEFAULT_PCT = 15;
const MAX_PCT = 100;

let cache = { bonus: { enabled: false, pct: DEFAULT_PCT }, expiresAt: 0 };

function createBonusError(message, { code = "INVALID_DEPOSIT_BONUS", status = 400 } = {}) {
  const error = new Error(message);
  error.code = code;
  error.status = status;
  return error;
}

function getCollection() {
  if (!mongoose.connection?.db) {
    throw createBonusError("Database connection is not ready", {
      code: "SETTINGS_DATABASE_NOT_READY",
      status: 503,
    });
  }

  return mongoose.connection.db.collection("app_settings");
}

function isValidPct(value) {
  return Number.isFinite(value) && value > 0 && value <= MAX_PCT;
}

/* A missing or broken document means the bonus is off. */
function normalizeStored(value) {
  const pct = Number(value?.pct);

  return {
    enabled: value?.enabled === true,
    pct: isValidPct(pct) ? pct : DEFAULT_PCT,
  };
}

/* Always reads the database: what customers are paid must never be stale. */
async function getBonus() {
  const document = await getCollection().findOne({ key: SETTINGS_KEY });

  cache = {
    bonus: normalizeStored(document?.value),
    expiresAt: Date.now() + CACHE_TTL_MS,
  };

  return cache.bonus;
}

/* What customers are shown: 0 while the bonus is off. Cached, never throws. */
async function getPublicBonusPct() {
  if (Date.now() >= cache.expiresAt) {
    try {
      await getBonus();
    } catch (error) {
      console.error("Deposit bonus load error:", error.message);
      cache.expiresAt = Date.now() + 5000;
    }
  }

  return cache.bonus.enabled ? cache.bonus.pct : 0;
}

function calculateBonus(amount, pct) {
  const value = Number(amount);

  if (!Number.isFinite(value) || value <= 0 || !isValidPct(Number(pct))) {
    return 0;
  }

  return Math.round(value * Number(pct)) / 100;
}

/*
 * The bonus for a deposit being credited right now. Throws if the setting
 * cannot be read, so the credit fails as a whole and the webhook is retried
 * rather than silently paying without the promised bonus.
 */
async function quoteBonus(amount) {
  const { enabled, pct } = await getBonus();
  const bonusAmount = enabled ? calculateBonus(amount, pct) : 0;

  return { bonusAmount, bonusPct: bonusAmount > 0 ? pct : 0 };
}

/* Saves only the fields given, so editing the % never flips the switch. */
async function updateBonus(input = {}, { adminId = null } = {}) {
  const changes = {};

  if (input.enabled !== undefined) {
    if (typeof input.enabled !== "boolean") {
      throw createBonusError("enabled must be true or false");
    }

    changes["value.enabled"] = input.enabled;
  }

  if (input.pct !== undefined) {
    const pct = Math.round(Number(input.pct) * 100) / 100;

    if (!isValidPct(pct)) {
      throw createBonusError(`Bonus must be above 0 and at most ${MAX_PCT}%`);
    }

    changes["value.pct"] = pct;
  }

  if (!Object.keys(changes).length) {
    throw createBonusError("Nothing to update");
  }

  const now = new Date();

  await getCollection().updateOne(
    { key: SETTINGS_KEY },
    {
      $set: { ...changes, updatedAt: now, updatedBy: adminId },
      $setOnInsert: { key: SETTINGS_KEY, createdAt: now },
    },
    { upsert: true },
  );

  return getBonus();
}

/*
 * Totals for the admin overview. `unspent` assumes bonus money is spent last:
 * per customer, the smaller of their balance and the bonus they received. It is
 * the most still owed if the bonus were switched off.
 */
async function getBonusStats({ todayStart }) {
  const todayOnly = (field) => ({
    $sum: {
      $map: {
        input: "$deposits",
        as: "tx",
        in: { $cond: [{ $gte: ["$$tx.createdAt", todayStart] }, `$$tx.${field}`, 0] },
      },
    },
  });

  const [row] = await Wallet.aggregate([
    { $match: { "transactions.bonusAmount": { $gt: 0 } } },
    {
      $project: {
        balance: { $max: [{ $ifNull: ["$balance", 0] }, 0] },
        deposits: {
          $filter: {
            input: "$transactions",
            as: "tx",
            cond: {
              $and: [
                { $eq: ["$$tx.type", "deposit"] },
                { $eq: ["$$tx.status", "completed"] },
                { $ne: ["$$tx.environment", "test"] },
                { $ne: ["$$tx.balanceField", "testBalance"] },
                { $gt: [{ $ifNull: ["$$tx.bonusAmount", 0] }, 0] },
              ],
            },
          },
        },
      },
    },
    {
      $project: {
        balance: 1,
        bonus: { $sum: "$deposits.bonusAmount" },
        bonusedDeposits: { $sum: "$deposits.amount" },
        todayBonus: todayOnly("bonusAmount"),
        todayBonusedDeposits: todayOnly("amount"),
      },
    },
    {
      $group: {
        _id: null,
        totalBonus: { $sum: "$bonus" },
        bonusedDeposits: { $sum: "$bonusedDeposits" },
        unspent: { $sum: { $min: ["$balance", "$bonus"] } },
        todayBonus: { $sum: "$todayBonus" },
        todayBonusedDeposits: { $sum: "$todayBonusedDeposits" },
      },
    },
  ]);

  const { enabled, pct } = await getBonus();

  return {
    enabled,
    pct,
    totalBonus: Number(row?.totalBonus || 0),
    bonusedDeposits: Number(row?.bonusedDeposits || 0),
    unspent: Number(row?.unspent || 0),
    todayBonus: Number(row?.todayBonus || 0),
    todayBonusedDeposits: Number(row?.todayBonusedDeposits || 0),
  };
}

module.exports = {
  getBonus,
  getPublicBonusPct,
  quoteBonus,
  updateBonus,
  getBonusStats,
};
