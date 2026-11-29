const mongoose = require("mongoose");
const PricingRule = require("../models/PricingRule");

const VALID_SERVERS = new Set(["server1", "server2"]);
const VALID_PRICING_MODES = new Set([
  "fixed",
  "percentage",
  "cost_plus",
]);
const VALID_PRICING_STYLES = new Set([
  "cheapest_buffer",
  "fixed_operator",
]);

const EXCHANGE_RATE_SETTING_KEY = "pricing.ngn_per_usd";
const DEFAULT_NGN_PER_USD = 1600;
const EXCHANGE_RATE_CACHE_TTL_MS = 60 * 1000;

const DEFAULT_MINIMUM_PRICE_SETTING_KEY =
  "pricing.default_minimum_number_price_ngn";
const DEFAULT_MINIMUM_NUMBER_PRICE_NGN = 1000;
const DEFAULT_MINIMUM_PRICE_CACHE_TTL_MS =
  60 * 1000;

let exchangeRateCache = {
  rate: null,
  updatedAt: null,
  source: null,
  expiresAt: 0,
};

let defaultMinimumPriceCache = {
  amount: null,
  updatedAt: null,
  source: null,
  expiresAt: 0,
};

function createPricingError(message, { code = "PRICING_ERROR", status = 400 } = {}) {
  const error = new Error(message);
  error.code = code;
  error.status = status;
  return error;
}

function normalizeServer(value) {
  const server = String(value || "").trim().toLowerCase();
  if (!VALID_SERVERS.has(server)) {
    throw createPricingError("Please select a valid server", {
      code: "INVALID_SERVER",
    });
  }
  return server;
}

function normalizeCountry(value) {
  const country = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
  if (!country) {
    throw createPricingError("Country is required", { code: "COUNTRY_REQUIRED" });
  }
  return country;
}

function normalizeService(value) {
  const service = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "");
  if (!service) {
    throw createPricingError("Service is required", { code: "SERVICE_REQUIRED" });
  }
  return service;
}

function normalizeDisplayName(value) {
  return String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
}
function normalizeServiceDisplayName(value) {
  return normalizeDisplayName(value).replace(/\s+/g, "");
}
function normalizeOperator(value) {
  return String(value || "any").trim().toLowerCase() || "any";
}
function normalizeCurrency(value) {
  return String(value || "NGN").trim().toUpperCase();
}
function finiteNonNegative(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : fallback;
}

/*
 * Cheapest + buffer (same model as DanSMS):
 *   floor    = cheapest trusted live operator cost
 *   maxCost  = floor x (1 + buffer%)   -> the most we will pay an operator
 *   basis    = maxCost                 -> markup is applied to this, so the
 *                                         margin holds whichever operator fills
 * Only Server 1 (SMSBower) has a price-tier ladder. Server 2 (BenOTP) prices
 * on the bare cost, so its buffer is always treated as 0.
 */
const MAX_BUFFER_PERCENT = 500;
const SERVERS_WITH_PRICE_BUFFER = new Set(["server1"]);

/* A fallback operator may cost at most 99% of what the customer paid. */
const PROFIT_FLOOR_PERCENT = 1;

function normalizeBufferPercent(value, fallback = 50) {
  const number = Number(value);
  const safe = Number.isFinite(number) && number >= 0 ? number : fallback;
  return Math.min(MAX_BUFFER_PERCENT, Math.max(0, safe));
}

function getDefaultBufferPercent() {
  return normalizeBufferPercent(
    process.env.AUTO_PRICING_MAX_PRICE_BUFFER_PERCENT,
    50
  );
}

function serverUsesPriceBuffer(server) {
  return SERVERS_WITH_PRICE_BUFFER.has(
    String(server || "").trim().toLowerCase()
  );
}

function getEffectiveBufferPercent(server, bufferPercent) {
  return serverUsesPriceBuffer(server)
    ? normalizeBufferPercent(bufferPercent, getDefaultBufferPercent())
    : 0;
}

/* Highest provider cost (NGN) a fallback operator may have for a paid price. */
function getMaxFallbackCostNgn(paidAmountNgn) {
  const paid = Number(paidAmountNgn);
  if (!Number.isFinite(paid) || paid <= 0) return 0;
  return Math.floor(paid * (1 - PROFIT_FLOOR_PERCENT / 100));
}

function normalizePricingStyle(value, operator = "any") {
  const style = String(value || "").trim().toLowerCase();
  if (VALID_PRICING_STYLES.has(style)) return style;

  /* Backward compatibility with rules saved before Pricing Style existed. */
  return normalizeOperator(operator) === "any"
    ? "cheapest_buffer"
    : "fixed_operator";
}

function getEnvironmentExchangeRate() {
  const configured = Number(process.env.NGN_PER_USD);

  return Number.isFinite(configured) && configured > 0
    ? configured
    : DEFAULT_NGN_PER_USD;
}

function getCachedExchangeRateValue() {
  const cached = Number(exchangeRateCache.rate);

  if (Number.isFinite(cached) && cached > 0) {
    return cached;
  }

  return getEnvironmentExchangeRate();
}

function getEnvironmentDefaultMinimumPrice() {
  const configured = Number(
    process.env.AUTO_PRICING_MINIMUM_NGN
  );

  return Number.isFinite(configured) &&
    configured > 0
    ? configured
    : DEFAULT_MINIMUM_NUMBER_PRICE_NGN;
}

function getCachedDefaultMinimumPriceValue() {
  const cached = Number(
    defaultMinimumPriceCache.amount
  );

  if (Number.isFinite(cached) && cached > 0) {
    return cached;
  }

  return getEnvironmentDefaultMinimumPrice();
}

function getSettingsCollection() {
  if (!mongoose.connection?.db) {
    throw createPricingError("Database connection is not ready", {
      code: "SETTINGS_DATABASE_NOT_READY",
      status: 503,
    });
  }

  return mongoose.connection.db.collection("app_settings");
}

async function getExchangeRate({ forceRefresh = false } = {}) {
  if (
    !forceRefresh &&
    Number.isFinite(Number(exchangeRateCache.rate)) &&
    Date.now() < exchangeRateCache.expiresAt
  ) {
    return {
      rate: Number(exchangeRateCache.rate),
      updatedAt: exchangeRateCache.updatedAt,
      source: exchangeRateCache.source || "database",
    };
  }

  try {
    const collection = getSettingsCollection();
    let setting = await collection.findOne({
      key: EXCHANGE_RATE_SETTING_KEY,
    });

    if (!setting) {
      const now = new Date();

      await collection.updateOne(
        { key: EXCHANGE_RATE_SETTING_KEY },
        {
          $setOnInsert: {
            key: EXCHANGE_RATE_SETTING_KEY,
            value: DEFAULT_NGN_PER_USD,
            currencyFrom: "USD",
            currencyTo: "NGN",
            createdAt: now,
            updatedAt: now,
          },
        },
        { upsert: true }
      );

      setting = await collection.findOne({
        key: EXCHANGE_RATE_SETTING_KEY,
      });
    }

    const rate = Number(setting?.value);

    if (!Number.isFinite(rate) || rate <= 0) {
      throw createPricingError("Saved USD to NGN rate is invalid", {
        code: "INVALID_SAVED_EXCHANGE_RATE",
        status: 500,
      });
    }

    exchangeRateCache = {
      rate,
      updatedAt: setting?.updatedAt || null,
      source: "database",
      expiresAt: Date.now() + EXCHANGE_RATE_CACHE_TTL_MS,
    };

    /* Keep legacy code that still reads process.env in sync for this process. */
    process.env.NGN_PER_USD = String(rate);

    return {
      rate,
      updatedAt: exchangeRateCache.updatedAt,
      source: "database",
    };
  } catch (error) {
    const rate = getCachedExchangeRateValue();

    exchangeRateCache = {
      rate,
      updatedAt: exchangeRateCache.updatedAt,
      source: "environment_fallback",
      expiresAt: Date.now() + 5000,
    };

    if (process.env.NODE_ENV !== "production") {
      console.warn("[Pricing] exchange-rate database fallback:", error.message);
    }

    return {
      rate,
      updatedAt: exchangeRateCache.updatedAt,
      source: "environment_fallback",
    };
  }
}

async function setExchangeRate(value, updatedBy = null) {
  const rate = Number(value);

  if (!Number.isFinite(rate) || rate <= 0 || rate > 1000000) {
    throw createPricingError("Enter a valid USD to NGN exchange rate", {
      code: "INVALID_EXCHANGE_RATE",
      status: 400,
    });
  }

  const collection = getSettingsCollection();
  const now = new Date();

  await collection.updateOne(
    { key: EXCHANGE_RATE_SETTING_KEY },
    {
      $set: {
        value: rate,
        currencyFrom: "USD",
        currencyTo: "NGN",
        updatedAt: now,
        updatedBy: updatedBy || null,
      },
      $setOnInsert: {
        key: EXCHANGE_RATE_SETTING_KEY,
        createdAt: now,
      },
    },
    { upsert: true }
  );

  exchangeRateCache = {
    rate,
    updatedAt: now,
    source: "database",
    expiresAt: Date.now() + EXCHANGE_RATE_CACHE_TTL_MS,
  };

  process.env.NGN_PER_USD = String(rate);

  return {
    rate,
    updatedAt: now,
    source: "database",
  };
}

async function getDefaultMinimumPrice({
  forceRefresh = false,
} = {}) {
  if (
    !forceRefresh &&
    Number.isFinite(
      Number(defaultMinimumPriceCache.amount)
    ) &&
    Date.now() <
      defaultMinimumPriceCache.expiresAt
  ) {
    return {
      amount: Number(
        defaultMinimumPriceCache.amount
      ),
      updatedAt:
        defaultMinimumPriceCache.updatedAt,
      source:
        defaultMinimumPriceCache.source ||
        "database",
    };
  }

  try {
    const collection = getSettingsCollection();
    let setting = await collection.findOne({
      key: DEFAULT_MINIMUM_PRICE_SETTING_KEY,
    });

    if (!setting) {
      const now = new Date();
      const initialAmount =
        getEnvironmentDefaultMinimumPrice();

      await collection.updateOne(
        {
          key:
            DEFAULT_MINIMUM_PRICE_SETTING_KEY,
        },
        {
          $setOnInsert: {
            key:
              DEFAULT_MINIMUM_PRICE_SETTING_KEY,
            value: initialAmount,
            currency: "NGN",
            createdAt: now,
            updatedAt: now,
          },
        },
        { upsert: true }
      );

      setting = await collection.findOne({
        key:
          DEFAULT_MINIMUM_PRICE_SETTING_KEY,
      });
    }

    const amount = Number(setting?.value);

    if (
      !Number.isFinite(amount) ||
      amount <= 0
    ) {
      throw createPricingError(
        "Saved default minimum number price is invalid",
        {
          code:
            "INVALID_SAVED_DEFAULT_MINIMUM_PRICE",
          status: 500,
        }
      );
    }

    defaultMinimumPriceCache = {
      amount,
      updatedAt: setting?.updatedAt || null,
      source: "database",
      expiresAt:
        Date.now() +
        DEFAULT_MINIMUM_PRICE_CACHE_TTL_MS,
    };

    /*
     * Keep old code that still reads the environment
     * variable in sync for this running process.
     */
    process.env.AUTO_PRICING_MINIMUM_NGN =
      String(amount);

    return {
      amount,
      updatedAt:
        defaultMinimumPriceCache.updatedAt,
      source: "database",
    };
  } catch (error) {
    const amount =
      getCachedDefaultMinimumPriceValue();

    defaultMinimumPriceCache = {
      amount,
      updatedAt:
        defaultMinimumPriceCache.updatedAt,
      source: "environment_fallback",
      expiresAt: Date.now() + 5000,
    };

    if (process.env.NODE_ENV !== "production") {
      console.warn(
        "[Pricing] default-minimum database fallback:",
        error.message
      );
    }

    return {
      amount,
      updatedAt:
        defaultMinimumPriceCache.updatedAt,
      source: "environment_fallback",
    };
  }
}

async function setDefaultMinimumPrice(
  value,
  updatedBy = null
) {
  const amount = Number(value);

  if (
    !Number.isFinite(amount) ||
    amount <= 0 ||
    amount > 100000000
  ) {
    throw createPricingError(
      "Enter a valid default minimum number price",
      {
        code:
          "INVALID_DEFAULT_MINIMUM_PRICE",
        status: 400,
      }
    );
  }

  const collection = getSettingsCollection();
  const now = new Date();

  await collection.updateOne(
    {
      key: DEFAULT_MINIMUM_PRICE_SETTING_KEY,
    },
    {
      $set: {
        value: amount,
        currency: "NGN",
        updatedAt: now,
        updatedBy: updatedBy || null,
      },
      $setOnInsert: {
        key: DEFAULT_MINIMUM_PRICE_SETTING_KEY,
        createdAt: now,
      },
    },
    { upsert: true }
  );

  defaultMinimumPriceCache = {
    amount,
    updatedAt: now,
    source: "database",
    expiresAt:
      Date.now() +
      DEFAULT_MINIMUM_PRICE_CACHE_TTL_MS,
  };

  process.env.AUTO_PRICING_MINIMUM_NGN =
    String(amount);

  return {
    amount,
    updatedAt: now,
    source: "database",
  };
}

function convertProviderCostToNaira(providerPrice, providerCurrency) {
  const price = Number(providerPrice);
  if (!Number.isFinite(price) || price <= 0) {
    throw createPricingError("The server returned an invalid provider price", {
      code: "INVALID_PROVIDER_PRICE",
      status: 502,
    });
  }

  const currency = normalizeCurrency(providerCurrency);
  if (currency === "NGN") return Math.ceil(price);
  if (currency !== "USD") {
    throw createPricingError(`Unsupported provider currency: ${currency}`, {
      code: "UNSUPPORTED_PROVIDER_CURRENCY",
      status: 500,
    });
  }

  const exchangeRate = getCachedExchangeRateValue();

  return Math.ceil(price * exchangeRate);
}

/*
 * Convert a naira cap into the provider's currency for its maxPrice field,
 * rounding DOWN so the provider can never charge above the naira cap.
 */
function convertNairaToProviderCurrency(amountNgn, providerCurrency) {
  const amount = Number(amountNgn);
  if (!Number.isFinite(amount) || amount <= 0) return null;

  const currency = normalizeCurrency(providerCurrency);
  if (currency === "NGN") return Math.floor(amount);
  if (currency !== "USD") return null;

  const rate = getCachedExchangeRateValue();
  const usd = Math.floor((amount / rate) * 100) / 100;
  return usd > 0 ? usd : null;
}

/*
 * For a Fixed price rule, the most an operator may cost (99% of the fixed
 * price). null for other pricing modes.
 */
function getFixedPriceCostLimitNgn(rule) {
  if (!rule || String(rule.pricingMode || "").toLowerCase() !== "fixed") {
    return null;
  }

  const limit = getMaxFallbackCostNgn(rule.fixedSellingPrice);
  return limit > 0 ? limit : null;
}

function normalizeRuleInput(input = {}) {
  const pricingMode = String(input.pricingMode || "percentage")
    .trim()
    .toLowerCase();
  if (!VALID_PRICING_MODES.has(pricingMode)) {
    throw createPricingError("Select a valid pricing mode", {
      code: "INVALID_PRICING_MODE",
    });
  }

  const requestedOperator = normalizeOperator(input.operator);
  const pricingStyle = normalizePricingStyle(input.pricingStyle, requestedOperator);
  const operator = pricingStyle === "cheapest_buffer" ? "any" : requestedOperator;

  if (pricingStyle === "fixed_operator" && operator === "any") {
    throw createPricingError("Choose an operator for Fixed operator pricing", {
      code: "FIXED_OPERATOR_REQUIRED",
    });
  }

  const normalized = {
    server: normalizeServer(input.server),
    country: normalizeCountry(input.country),
    countryName: String(input.countryName || "").trim(),
    service: normalizeService(input.service),
    serviceName: String(input.serviceName || "").trim(),
    operator,
    pricingStyle,
    /*
     * Price buffer: how far above the cheapest operator cost the system may
     * pay (50 => up to 1.5x the floor). The customer price is based on that
     * ceiling. Ignored by Fixed operator rules and by Server 2.
     */
    maxPriceBufferPercent: normalizeBufferPercent(
      input.maxPriceBufferPercent,
      50
    ),
    pricingMode,
    fixedSellingPrice: finiteNonNegative(input.fixedSellingPrice),
    markupPercent: finiteNonNegative(input.markupPercent),
    fixedMarkup: finiteNonNegative(input.fixedMarkup),
    minimumSellingPrice: finiteNonNegative(input.minimumSellingPrice),
    isActive: input.isActive !== false,
    notes: String(input.notes || "").trim(),
  };

  if (pricingMode === "fixed" && normalized.fixedSellingPrice <= 0) {
    throw createPricingError("Fixed selling price must be greater than zero", {
      code: "INVALID_FIXED_PRICE",
    });
  }

  return normalized;
}

function ruleMatchesSelection(rule, { country, service, countryName = "", serviceName = "" }) {
  const normalizedCountry = normalizeCountry(country);
  const normalizedService = normalizeService(service);
  const normalizedCountryName = normalizeDisplayName(countryName);
  const normalizedServiceName = normalizeServiceDisplayName(serviceName);

  const countryMatches =
    normalizeCountry(rule.country) === normalizedCountry ||
    (normalizedCountryName &&
      normalizeDisplayName(rule.countryName) &&
      normalizeDisplayName(rule.countryName) === normalizedCountryName);

  const serviceMatches =
    normalizeService(rule.service) === normalizedService ||
    (normalizedServiceName &&
      normalizeServiceDisplayName(rule.serviceName) &&
      normalizeServiceDisplayName(rule.serviceName) === normalizedServiceName);

  return countryMatches && serviceMatches;
}

async function findRulesForSelection({
  server,
  country,
  service,
  countryName = "",
  serviceName = "",
}) {
  const normalizedServer = normalizeServer(server);
  const normalizedCountry = normalizeCountry(country);
  const normalizedService = normalizeService(service);

  const exact = await PricingRule.find({
    server: normalizedServer,
    country: normalizedCountry,
    service: normalizedService,
    isActive: true,
  })
    .sort({ updatedAt: -1 })
    .lean();

  if (exact.length) return exact;

  const candidates = await PricingRule.find({
    server: normalizedServer,
    isActive: true,
  })
    .sort({ updatedAt: -1 })
    .lean();

  return candidates.filter((rule) =>
    ruleMatchesSelection(rule, {
      country: normalizedCountry,
      service: normalizedService,
      countryName,
      serviceName,
    })
  );
}

/*
 * One active rule per server + country + service (saving a rule deactivates
 * its siblings). If older duplicates are still active, the newest one wins,
 * and the strategy and the price always read the SAME rule.
 */
async function findPreferredOperatorRule(options) {
  const rules = await findRulesForSelection(options);
  return rules[0] || null;
}

async function findApplicableRule({
  server,
  country,
  service,
  countryName = "",
  serviceName = "",
}) {
  return findPreferredOperatorRule({
    server,
    country,
    service,
    countryName,
    serviceName,
  });
}

async function resolvePricingStrategy({
  server,
  country,
  service,
  countryName = "",
  serviceName = "",
  requestedOperator = "any",
}) {
  const requested = normalizeOperator(requestedOperator);

  if (requested !== "any") {
    return {
      operator: requested,
      pricingStyle: "fixed_operator",
      maxPriceBufferPercent: 0,
      rule: null,
      source: "customer_operator",
    };
  }

  const rule = await findPreferredOperatorRule({
    server,
    country,
    service,
    countryName,
    serviceName,
  });

  if (rule) {
    const pricingStyle = normalizePricingStyle(rule.pricingStyle, rule.operator);
    return {
      operator:
        pricingStyle === "fixed_operator"
          ? normalizeOperator(rule.operator)
          : "any",
      pricingStyle,
      maxPriceBufferPercent: normalizeBufferPercent(
        rule.maxPriceBufferPercent,
        getDefaultBufferPercent()
      ),
      rule,
      source: "database",
    };
  }

  return {
    operator: "any",
    pricingStyle: "cheapest_buffer",
    maxPriceBufferPercent: getDefaultBufferPercent(),
    rule: null,
    source: "automatic_default",
  };
}

async function resolveEffectiveOperator(options) {
  return (await resolvePricingStrategy(options)).operator;
}

function createDefaultRule({
  server,
  country,
  service,
  operator,
  minimumSellingPrice =
    getCachedDefaultMinimumPriceValue(),
}) {
  return {
    _id: null,
    server,
    country,
    service,
    operator,
    pricingStyle: "cheapest_buffer",
    maxPriceBufferPercent: getDefaultBufferPercent(),
    pricingMode: "cost_plus",
    fixedSellingPrice: 0,
    markupPercent: 0,
    fixedMarkup: finiteNonNegative(process.env.AUTO_PRICING_BUFFER_NGN, 200),
    minimumSellingPrice: finiteNonNegative(
      minimumSellingPrice,
      getCachedDefaultMinimumPriceValue()
    ),
    isActive: true,
    source: "automatic_cheapest_buffer",
  };
}

function calculateSellingPrice(providerCostBasisNgn, rule) {
  let sellingPrice;

  if (rule.pricingMode === "fixed") {
    /*
     * FIXED PRICE IS FINAL: the customer pays exactly this amount. No buffer,
     * markup, rule minimum or global minimum can raise it. If no operator is
     * cheap enough to leave 1% profit at this price, the order is refused
     * instead (see resolveCustomerPricing).
     */
    sellingPrice = Math.ceil(Number(rule.fixedSellingPrice));

    if (!Number.isFinite(sellingPrice) || sellingPrice <= 0) {
      throw createPricingError("The configured fixed price is invalid", {
        code: "INVALID_SELLING_PRICE",
        status: 500,
      });
    }

    return sellingPrice;
  } else if (rule.pricingMode === "cost_plus") {
    sellingPrice = Math.ceil(
      providerCostBasisNgn + finiteNonNegative(rule.fixedMarkup, 0)
    );
  } else {
    /*
     * Percentage markup is applied to the ACTUAL selected provider cost only.
     * Example: ₦2,000 + 50% = ₦3,000.
     */
    sellingPrice = Math.ceil(
      providerCostBasisNgn *
        (1 + finiteNonNegative(rule.markupPercent, 0) / 100)
    );
  }

  sellingPrice = Math.max(
    Math.ceil(sellingPrice),
    Math.ceil(finiteNonNegative(rule.minimumSellingPrice, 0))
  );

  if (!Number.isFinite(sellingPrice) || sellingPrice <= 0) {
    throw createPricingError("The configured selling price is invalid", {
      code: "INVALID_SELLING_PRICE",
      status: 500,
    });
  }

  return sellingPrice;
}

async function resolveCustomerPricing({
  server,
  country,
  service,
  countryName = "",
  serviceName = "",
  operator = "any",
  providerPrice,
  providerCurrency,
  pricingBasisNgn = null,
  pricingStyle: pricingStyleOverride = null,
  lockedSellingPrice = null,
  allowLockedLoss = false,
  draftRule = null,
}) {
  const [exchangeRate, globalMinimumPrice] = await Promise.all([
    getExchangeRate(),
    getDefaultMinimumPrice(),
  ]);
  const normalizedServer = normalizeServer(server);
  const normalizedCountry = normalizeCountry(country);
  const normalizedService = normalizeService(service);
  const normalizedOperator = normalizeOperator(operator);
  const providerCostNgn = convertProviderCostToNaira(
    providerPrice,
    providerCurrency
  );

  let rule;
  if (draftRule) {
    rule = {
      ...normalizeRuleInput({
        ...draftRule,
        server: normalizedServer,
        country: normalizedCountry,
        service: normalizedService,
        operator:
          String(draftRule.pricingStyle) === "cheapest_buffer"
            ? "any"
            : normalizedOperator,
      }),
      _id: draftRule._id || null,
      source: "draft",
    };
  } else {
    rule = await findApplicableRule({
      server: normalizedServer,
      country: normalizedCountry,
      service: normalizedService,
      countryName,
      serviceName,
      operator: normalizedOperator,
    });
  }

  if (!rule) {
    rule = createDefaultRule({
      server: normalizedServer,
      country: normalizedCountry,
      service: normalizedService,
      operator: normalizedOperator,
      minimumSellingPrice:
        globalMinimumPrice.amount,
    });
  }

  /*
   * The admin "Default minimum number price" is a GLOBAL floor.
   * It applies to every number price, including saved country/service rules.
   * A saved rule may set a HIGHER minimum, but it can never lower the global
   * floor. This lets the admin change e.g. ₦1,000 -> ₦1,500 once and have
   * Signal/WhatsApp/Telegram/etc. all respect it immediately.
   */
  const configuredRuleMinimum = finiteNonNegative(
    rule.minimumSellingPrice,
    0
  );
  const globalMinimumSellingPrice = finiteNonNegative(
    globalMinimumPrice.amount,
    getCachedDefaultMinimumPriceValue()
  );
  const effectiveMinimumSellingPrice = Math.max(
    configuredRuleMinimum,
    globalMinimumSellingPrice
  );
  const effectiveRule = {
    ...rule,
    minimumSellingPrice: effectiveMinimumSellingPrice,
  };

  /*
   * The caller's strategy wins (e.g. a customer-chosen operator is always
   * priced as a fixed operator), otherwise the rule's own style.
   */
  const overrideStyle = String(pricingStyleOverride || "").trim().toLowerCase();
  const pricingStyle = VALID_PRICING_STYLES.has(overrideStyle)
    ? overrideStyle
    : normalizePricingStyle(effectiveRule.pricingStyle, effectiveRule.operator);

  const bufferPercent = normalizeBufferPercent(
    effectiveRule.maxPriceBufferPercent,
    getDefaultBufferPercent()
  );
  const effectiveBufferPercent =
    pricingStyle === "cheapest_buffer"
      ? getEffectiveBufferPercent(normalizedServer, bufferPercent)
      : 0;

  /*
   * Cheapest + buffer: markup goes on the buffered ceiling
   * (floor x (1 + buffer%)). The automatic selector passes that ceiling as
   * pricingBasisNgn; without it, the ceiling is derived from this cost.
   * Fixed operator: markup goes on the operator's own cost, no buffer.
   */
  const basisCandidate = Number(pricingBasisNgn);
  let effectiveBasisNgn = providerCostNgn;

  if (pricingStyle === "cheapest_buffer") {
    effectiveBasisNgn =
      Number.isFinite(basisCandidate) && basisCandidate > 0
        ? Math.max(providerCostNgn, Math.ceil(basisCandidate))
        : Math.ceil(providerCostNgn * (1 + effectiveBufferPercent / 100));
  }

  let sellingPrice = calculateSellingPrice(effectiveBasisNgn, effectiveRule);

  /*
   * Price lock: once the customer has paid, a fallback operator is charged at
   * that same price as long as it costs at most 99% of it.
   * allowLockedLoss is only for a number the provider over-charged for and
   * that could not be cancelled: the customer still pays only what they saw.
   */
  const locked = Number(lockedSellingPrice);
  const lockAvailable = Number.isFinite(locked) && locked > 0;
  const priceLocked =
    lockAvailable &&
    (providerCostNgn <= getMaxFallbackCostNgn(locked) ||
      allowLockedLoss === true);

  if (priceLocked) {
    sellingPrice = Math.ceil(locked);
  }

  /*
   * NO-LOSS GUARD: every price must leave at least 1% profit
   * (operator cost <= 99% of the selling price). This runs on the quote,
   * before the customer's wallet is touched. The only exception is a number
   * already bought and impossible to cancel (allowLockedLoss).
   */
  if (
    providerCostNgn > getMaxFallbackCostNgn(sellingPrice) &&
    !(priceLocked && allowLockedLoss === true)
  ) {
    throw createPricingError(
      "No number is available at a profitable price for this selection right now. Please try again shortly.",
      { code: "SELLING_PRICE_BELOW_COST", status: 409 }
    );
  }

  const profit = sellingPrice - providerCostNgn;

  return {
    server: normalizedServer,
    country: normalizedCountry,
    service: normalizedService,
    operator: normalizedOperator,
    providerPrice: Number(providerPrice),
    providerCurrency: normalizeCurrency(providerCurrency),
    providerCostNgn,
    exchangeRateNgnPerUsd: exchangeRate.rate,
    pricingBasisNgn: effectiveBasisNgn,
    sellingPrice,
    profit,
    pricingRuleId: rule._id || null,
    pricingMode: effectiveRule.pricingMode,
    pricingStyle,
    maxPriceBufferPercent: bufferPercent,
    effectiveBufferPercent,
    priceLocked,
    pricingSource: effectiveRule.source || "database",
    pricingRuleMatched: Boolean(rule._id),
    configuredMinimumSellingPrice: configuredRuleMinimum,
    globalMinimumSellingPrice,
    effectiveMinimumSellingPrice,
    pricingSnapshot: {
      ruleId: rule._id ? String(rule._id) : null,
      pricingMode: effectiveRule.pricingMode,
      pricingStyle,
      maxPriceBufferPercent: bufferPercent,
      effectiveBufferPercent,
      priceLocked,
      pricingBasisNgn: effectiveBasisNgn,
      exchangeRateNgnPerUsd: exchangeRate.rate,
      fixedSellingPrice: finiteNonNegative(effectiveRule.fixedSellingPrice),
      markupPercent: finiteNonNegative(effectiveRule.markupPercent),
      fixedMarkup: finiteNonNegative(effectiveRule.fixedMarkup),
      minimumSellingPrice: effectiveMinimumSellingPrice,
      configuredMinimumSellingPrice: configuredRuleMinimum,
      globalMinimumSellingPrice,
      source: effectiveRule.source || "database",
      calculatedAt: new Date(),
    },
  };
}

module.exports = {
  VALID_SERVERS,
  VALID_PRICING_MODES,
  VALID_PRICING_STYLES,
  createPricingError,
  normalizeServer,
  normalizeCountry,
  normalizeService,
  normalizeDisplayName,
  normalizeServiceDisplayName,
  normalizeOperator,
  normalizePricingStyle,
  normalizeBufferPercent,
  getDefaultBufferPercent,
  serverUsesPriceBuffer,
  getEffectiveBufferPercent,
  getMaxFallbackCostNgn,
  convertNairaToProviderCurrency,
  getFixedPriceCostLimitNgn,
  normalizeRuleInput,
  getExchangeRate,
  setExchangeRate,
  getDefaultMinimumPrice,
  setDefaultMinimumPrice,
  convertProviderCostToNaira,
  ruleMatchesSelection,
  findApplicableRule,
  findPreferredOperatorRule,
  resolvePricingStrategy,
  resolveEffectiveOperator,
  resolveCustomerPricing,
};