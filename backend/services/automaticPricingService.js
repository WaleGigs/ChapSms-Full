const providerManager = require("./providers/providerManager");
const pricingService = require("./pricingService");

const selectionCache = new Map();

function positiveInteger(value, fallback, maximum = 20) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.min(parsed, maximum);
}

function getCacheTtlMs() {
  return positiveInteger(process.env.AUTO_OPERATOR_CACHE_TTL_MS, 15000, 120000);
}

/*
 * Operators with at least this much stock are "trusted" for the price floor
 * (large wholesale operators deliver reliably; tiny-stock ones often fail).
 * Same rule as DanSMS: >= 100, else >= 10, else any live operator.
 */
function getMinTrustedStock() {
  const configured = Number(process.env.AUTO_PRICING_MIN_OPERATOR_STOCK);
  return Number.isFinite(configured) && configured >= 0 ? configured : 100;
}

function getOperatorId(operator) {
  return String(
    operator?.id ?? operator?.operator ?? operator?.providerId ?? operator?.poolId ?? ""
  )
    .trim()
    .toLowerCase();
}

function getOperatorPrice(operator) {
  return Number(operator?.price ?? operator?.cost ?? operator?.amount);
}

function getOperatorStock(operator) {
  const stock = Number(operator?.stock ?? operator?.count ?? operator?.quantity ?? 0);
  return Number.isFinite(stock) ? Math.max(0, stock) : 0;
}

function normalizeExcludedOperators(values = []) {
  const items = Array.isArray(values) ? values : [values];

  return new Set(
    items
      .map((value) => String(value || "").trim().toLowerCase())
      .filter((value) => value && value !== "any")
  );
}

function getProviderReliability(operator) {
  for (const value of [
    operator?.successRate,
    operator?.success_rate,
    operator?.deliveryRate,
    operator?.delivery_rate,
    operator?.rate,
    operator?.quality,
  ]) {
    const number = Number(value);
    if (!Number.isFinite(number) || number < 0) continue;
    if (number <= 1) return number;
    if (number <= 100) return number / 100;
  }

  return null;
}

function normalizeProviderTier(value) {
  const tier = String(value || "").trim().toLowerCase();
  return ["gold", "silver", "bronze"].includes(tier) ? tier : "";
}

function normalizeCandidate(operator, fallbackCurrency) {
  const id = getOperatorId(operator);
  const providerPrice = getOperatorPrice(operator);
  const stock = getOperatorStock(operator);

  if (
    !id ||
    operator?.available === false ||
    stock <= 0 ||
    !Number.isFinite(providerPrice) ||
    providerPrice <= 0
  ) {
    return null;
  }

  const providerCurrency = String(
    operator?.currency || fallbackCurrency || "NGN"
  )
    .trim()
    .toUpperCase();

  let providerCostNgn;
  try {
    providerCostNgn = pricingService.convertProviderCostToNaira(
      providerPrice,
      providerCurrency
    );
  } catch {
    return null;
  }

  const rank = Number(operator?.providerRank ?? operator?.rank);
  const salesCount = Number(
    operator?.providerSalesCount ?? operator?.salesCount ?? operator?.sales_count
  );

  return {
    operator: id,
    name: String(operator?.name || operator?.label || `Operator ${id}`).trim(),
    providerPrice,
    providerCurrency,
    providerCostNgn,
    stock,
    providerReliability: getProviderReliability(operator),
    providerTier: normalizeProviderTier(
      operator?.providerTier ?? operator?.tier ?? operator?.level
    ),
    providerRank:
      Number.isFinite(rank) && rank > 0 ? Math.floor(rank) : null,
    providerSalesCount:
      Number.isFinite(salesCount) && salesCount >= 0 ? salesCount : null,
    providerStatsSource: String(
      operator?.providerStatsSource ?? operator?.statsSource ?? ""
    ).trim(),
  };
}

function tierWeight(tier) {
  if (tier === "gold") return 3;
  if (tier === "silver") return 2;
  if (tier === "bronze") return 1;
  return 0;
}

/*
 * Cheapest first (maximum profit, like DanSMS's "target the floor" step).
 * Equal costs are broken by SMSBower's provider statistics, then stock.
 */
function compareCheapestFirst(first, second) {
  if (first.providerCostNgn !== second.providerCostNgn) {
    return first.providerCostNgn - second.providerCostNgn;
  }

  const tierDifference =
    tierWeight(second.providerTier) - tierWeight(first.providerTier);
  if (tierDifference !== 0) return tierDifference;

  const firstRank = Number(first.providerRank);
  const secondRank = Number(second.providerRank);
  const firstHasRank = Number.isFinite(firstRank) && firstRank > 0;
  const secondHasRank = Number.isFinite(secondRank) && secondRank > 0;

  if (firstHasRank !== secondHasRank) return firstHasRank ? -1 : 1;
  if (firstHasRank && secondHasRank && firstRank !== secondRank) {
    return firstRank - secondRank;
  }

  const firstReliability = Number(first.providerReliability);
  const secondReliability = Number(second.providerReliability);
  const firstHasReliability = Number.isFinite(firstReliability);
  const secondHasReliability = Number.isFinite(secondReliability);

  if (firstHasReliability !== secondHasReliability) {
    return firstHasReliability ? -1 : 1;
  }
  if (
    firstHasReliability &&
    secondHasReliability &&
    firstReliability !== secondReliability
  ) {
    return secondReliability - firstReliability;
  }

  return second.stock - first.stock;
}

/* Floor = cheapest operator among the most trusted stock tier available. */
function getFloorCostNgn(candidates) {
  const minimum = getMinTrustedStock();
  const lowStock = Math.floor(minimum / 10);

  let trusted = candidates.filter((item) => item.stock >= minimum);
  if (!trusted.length) {
    trusted = candidates.filter((item) => item.stock >= lowStock);
  }
  if (!trusted.length) trusted = candidates;

  return trusted.reduce(
    (lowest, item) => Math.min(lowest, item.providerCostNgn),
    Number.POSITIVE_INFINITY
  );
}

/*
 * pool     = operators costing <= floor x (1 + buffer%), cheapest first
 * fallback = the more expensive operators, cheapest first. At purchase they
 *            may be used only while they cost <= 99% of what the customer paid.
 */
function buildSelectionPool(candidates, { server, bufferPercent }) {
  const sorted = [...candidates].sort(compareCheapestFirst);
  const floorCostNgn = getFloorCostNgn(sorted);
  const effectiveBufferPercent = pricingService.getEffectiveBufferPercent(
    server,
    bufferPercent
  );
  const maxCostNgn = Math.ceil(floorCostNgn * (1 + effectiveBufferPercent / 100));

  const pool = sorted.filter((item) => item.providerCostNgn <= maxCostNgn);
  const fallback = sorted.filter((item) => item.providerCostNgn > maxCostNgn);

  return {
    bufferPercent: pricingService.normalizeBufferPercent(bufferPercent),
    effectiveBufferPercent,
    floorCostNgn,
    maxCostNgn,
    pool,
    fallback,
  };
}

function cacheKey({ server, country, service, bufferPercent, exchangeRate, excluded }) {
  return [
    server,
    country,
    service,
    bufferPercent,
    exchangeRate,
    [...excluded].sort().join(","),
  ]
    .map((value) => String(value ?? "").trim().toLowerCase())
    .join("|");
}

/* Responses that prove an operator/pool has no number right now. */
const POOL_EMPTY_CODES = new Set([
  "NO_NUMBERS",
  "NO_NUMBER",
  "NO_STOCK",
  "OPERATOR_NOT_AVAILABLE",
  "POOL_UNAVAILABLE",
  "NO_OPERATORS",
  "WRONG_MAX_PRICE",
]);

function isPoolEmptyError(error) {
  return POOL_EMPTY_CODES.has(
    String(error?.code || "").trim().toUpperCase()
  );
}

function getCached(key) {
  const cached = selectionCache.get(key);
  if (!cached) return null;

  if (Date.now() > cached.expiresAt) {
    selectionCache.delete(key);
    return null;
  }

  return cached;
}

function putCached(key, value) {
  selectionCache.set(key, {
    ...value,
    expiresAt: Date.now() + getCacheTtlMs(),
  });
}

async function quoteOperator({ server, country, service, operator }) {
  const quote = await providerManager.getPrice({
    server,
    country,
    service,
    operator,
  });

  const price = Number(quote?.price);
  const stock = Number(quote?.stock);

  if (!Number.isFinite(price) || price <= 0) {
    const error = new Error("The selected operator returned an invalid price");
    error.status = 502;
    error.code = "INVALID_PRICE";
    throw error;
  }

  if (Number.isFinite(stock) && stock <= 0) {
    const error = new Error("The selected operator has no stock");
    error.status = 409;
    error.code = "NO_NUMBERS";
    throw error;
  }

  return quote;
}

function summarizeCandidate(item) {
  return {
    operator: item.operator,
    providerCostNgn: item.providerCostNgn,
    stock: item.stock,
    providerTier: item.providerTier || null,
    providerRank: item.providerRank ?? null,
    providerSalesCount: item.providerSalesCount ?? null,
    providerReliability:
      Number.isFinite(item.providerReliability)
        ? item.providerReliability
        : null,
    providerStatsSource: item.providerStatsSource || null,
  };
}

async function buildFreshSelection({
  server,
  country,
  service,
  maxPriceBufferPercent = 50,
  excludeOperators = [],
}) {
  const response = await providerManager.getOperators({
    server,
    country,
    service,
  });

  const currency = response?.currency || "NGN";
  const excludedOperators = normalizeExcludedOperators(excludeOperators);

  const candidates = (
    Array.isArray(response?.operators) ? response.operators : []
  )
    .map((item) => normalizeCandidate(item, currency))
    .filter(Boolean)
    .filter((item) => !excludedOperators.has(item.operator));

  if (!candidates.length) {
    const error = new Error(
      excludedOperators.size
        ? "No fallback operator with live stock is currently available"
        : "No operator with live stock is currently available"
    );
    error.status = 409;
    error.code = "NO_NUMBERS";
    throw error;
  }

  const selection = buildSelectionPool(candidates, {
    server,
    bufferPercent: maxPriceBufferPercent,
  });

  let lastError = null;

  for (const candidate of selection.pool) {
    try {
      const quote = await quoteOperator({
        server,
        country,
        service,
        operator: candidate.operator,
      });

      const freshCostNgn = pricingService.convertProviderCostToNaira(
        quote.price,
        quote.currency
      );

      return {
        operator: candidate.operator,
        quote,
        selected: { ...candidate, providerCostNgn: freshCostNgn },
        candidateCount: candidates.length,
        eligibleCount: selection.pool.length,
        bufferPercent: selection.bufferPercent,
        effectiveBufferPercent: selection.effectiveBufferPercent,
        maxPriceBufferPercent: selection.bufferPercent,
        floorCostNgn: selection.floorCostNgn,
        maxCostNgn: selection.maxCostNgn,

        /*
         * The customer price is based on the buffered ceiling, so the margin
         * holds whichever pool operator fills the order. If the live quote
         * moved above the ceiling, the live cost is used instead.
         */
        pricingBasisNgn: Math.max(selection.maxCostNgn, freshCostNgn),

        providerTier: candidate.providerTier || null,
        providerRank: candidate.providerRank ?? null,
        providerSalesCount: candidate.providerSalesCount ?? null,
        providerReliability:
          Number.isFinite(candidate.providerReliability)
            ? candidate.providerReliability
            : null,
        providerStatsSource: candidate.providerStatsSource || null,
        cheapPool: selection.pool.map(summarizeCandidate),
        fallbackPool: selection.fallback.map(summarizeCandidate),
        strategy: "cheapest_buffer",
      };
    } catch (error) {
      lastError = error;
    }
  }

  if (lastError) throw lastError;

  const error = new Error("No automatic operator could provide a valid live quote");
  error.status = 409;
  error.code = "NO_NUMBERS";
  throw error;
}

async function resolveAutomaticQuote({
  server,
  country,
  service,
  maxPriceBufferPercent = 50,
  excludeOperators = [],
  fresh = false,
}) {
  const exchangeRate = await pricingService.getExchangeRate();
  const bufferPercent = pricingService.normalizeBufferPercent(
    maxPriceBufferPercent
  );
  const excluded = normalizeExcludedOperators(excludeOperators);
  const key = cacheKey({
    server,
    country,
    service,
    bufferPercent,
    exchangeRate: exchangeRate.rate,
    excluded,
  });

  const cached = fresh ? null : getCached(key);

  if (cached?.operator) {
    try {
      const quote = await quoteOperator({
        server,
        country,
        service,
        operator: cached.operator,
      });

      const costNgn = pricingService.convertProviderCostToNaira(
        quote.price,
        quote.currency
      );

      return {
        ...cached,
        quote,
        pricingBasisNgn: Math.max(cached.maxCostNgn, costNgn),
        selected: cached.selected
          ? { ...cached.selected, providerCostNgn: costNgn }
          : null,
        strategy: `${cached.strategy}_cached`,
      };
    } catch {
      selectionCache.delete(key);
    }
  }

  try {
    const selection = await buildFreshSelection({
      server,
      country,
      service,
      maxPriceBufferPercent: bufferPercent,
      excludeOperators: [...excluded],
    });

    const { quote, ...cacheable } = selection;
    putCached(key, cacheable);

    return selection;
  } catch (operatorError) {
    /*
     * Operator list unavailable: price from the provider's own quote, with the
     * same buffer applied to it. The purchase then buys without naming an
     * operator ("any").
     */
    try {
      const quote = await providerManager.getPrice({
        server,
        country,
        service,
        operator: "any",
      });

      /* Never let the "any" quote hand back an excluded (empty) pool. */
      const quotedOperator = String(quote?.operator || "")
        .trim()
        .toLowerCase();
      if (quotedOperator && excluded.has(quotedOperator)) {
        throw operatorError;
      }

      const providerCostNgn = pricingService.convertProviderCostToNaira(
        quote.price,
        quote.currency
      );
      const effectiveBufferPercent = pricingService.getEffectiveBufferPercent(
        server,
        bufferPercent
      );
      const maxCostNgn = Math.ceil(
        providerCostNgn * (1 + effectiveBufferPercent / 100)
      );

      return {
        operator:
          String(quote?.operator || "any").trim().toLowerCase() || "any",
        quote,
        selected: null,
        candidateCount: 0,
        eligibleCount: 0,
        bufferPercent,
        effectiveBufferPercent,
        maxPriceBufferPercent: bufferPercent,
        floorCostNgn: providerCostNgn,
        maxCostNgn,
        pricingBasisNgn: maxCostNgn,
        providerTier: null,
        providerRank: null,
        providerSalesCount: null,
        providerReliability: null,
        providerStatsSource: null,
        cheapPool: [],
        fallbackPool: [],
        strategy: "provider_any_fallback",
      };
    } catch {
      throw operatorError;
    }
  }
}

/*
 * Pool selection (admin Fixed operator rule):
 *   - The chosen pool has a number -> price it on its own cost + markup
 *     (buffer ignored).
 *   - The chosen pool is empty -> switch fully to Cheapest + buffer + markup
 *     (that price, cheapest-first ladder, 99% rule), skipping the empty pool.
 * Every request checks the chosen pool first, so it takes over again as soon
 * as it has stock.
 *
 * Returns { switchedToBuffer: false, operator, quote }
 *      or { switchedToBuffer: true, selection } (a resolveAutomaticQuote result)
 */
async function resolveFixedPoolQuote({
  server,
  country,
  service,
  operator,
  maxPriceBufferPercent = 50,
  fresh = false,
  maxPoolCostNgn = null,
}) {
  const pool = String(operator || "").trim().toLowerCase();
  const costLimit = Number(maxPoolCostNgn);

  try {
    const quote = await providerManager.getPrice({
      server,
      country,
      service,
      operator: pool,
    });

    const price = Number(quote?.price);
    const stock = Number(quote?.stock);
    const hasNumber =
      Number.isFinite(price) &&
      price > 0 &&
      !(Number.isFinite(stock) && stock <= 0);

    /*
     * With a Fixed price, a pool costing more than 99% of that price would
     * sell at a loss, so it counts as unusable and buffer pricing takes over.
     */
    let affordable = true;
    if (hasNumber && Number.isFinite(costLimit) && costLimit > 0) {
      try {
        affordable =
          pricingService.convertProviderCostToNaira(price, quote.currency) <=
          costLimit;
      } catch {
        affordable = false;
      }
    }

    if (hasNumber && affordable) {
      return { switchedToBuffer: false, operator: pool, quote };
    }
  } catch (error) {
    /* Unknown failures (timeouts, bad responses) are not "empty": surface them. */
    if (!isPoolEmptyError(error)) throw error;
  }

  const selection = await resolveAutomaticQuote({
    server,
    country,
    service,
    maxPriceBufferPercent,
    excludeOperators: [pool],
    fresh,
  });

  return {
    switchedToBuffer: true,
    selection: {
      ...selection,
      strategy: `fixed_pool_empty_${selection.strategy}`,
    },
  };
}

module.exports = {
  resolveAutomaticQuote,
  resolveFixedPoolQuote,
  buildSelectionPool,
  isPoolEmptyError,
};
