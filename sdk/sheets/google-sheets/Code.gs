/**
 * Convexity Google Sheets Custom Functions (=CVX_METRIC, =CVX_KPI, =CVX_SCORE, =CVX_DEBT).
 * Store your API key in Script Properties under CONVEXITY_API_KEY.
 */

function _cvxEvaluateSingle(fnName, symbol, arg, period, asOf) {
  var apiKey = PropertiesService.getScriptProperties().getProperty('CONVEXITY_API_KEY');
  if (!apiKey) {
    throw new Error('Set CONVEXITY_API_KEY in Apps Script Project Settings > Script Properties');
  }
  var baseUrl = PropertiesService.getScriptProperties().getProperty('CONVEXITY_BASE_URL') || 'https://convexityos.com';
  var payload = {
    cells: [
      {
        cell_id: 'gs0',
        fn: fnName,
        symbol: String(symbol || '').trim(),
        arg: arg ? String(arg) : null,
        period: period ? String(period) : 'annual',
        as_of: asOf ? String(asOf) : null
      }
    ]
  };
  var res = UrlFetchApp.fetch(baseUrl.replace(/\/$/, '') + '/api/v1/formula/evaluate', {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + apiKey },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });
  if (res.getResponseCode() >= 400) {
    throw new Error('Convexity HTTP ' + res.getResponseCode());
  }
  var env = JSON.parse(res.getContentText());
  var first = env && env.data && env.data[0] ? env.data[0] : null;
  if (!first) return null;
  if (first.error) throw new Error(first.error);
  return first.value;
}

/**
 * Point-in-time fundamental metric from Convexity.
 * @param {string} ticker Stock symbol, e.g. "NVDA"
 * @param {string} metric Metric key, e.g. "revenue" or "Revenues"
 * @param {string=} period "annual" or "quarter"
 * @param {string=} asOf Optional YYYY-MM-DD point-in-time cutoff
 * @return {number}
 * @customfunction
 */
function CVX_METRIC(ticker, metric, period, asOf) {
  return _cvxEvaluateSingle('CVX.METRIC', ticker, metric || 'revenue', period || 'annual', asOf || null);
}

/**
 * Extracted operational KPI from Convexity transcripts & filings.
 * @param {string} ticker Stock symbol, e.g. "SNOW"
 * @param {string} canonicalKey KPI canonical key, e.g. "net_revenue_retention"
 * @return {number}
 * @customfunction
 */
function CVX_KPI(ticker, canonicalKey) {
  return _cvxEvaluateSingle('CVX.KPI', ticker, canonicalKey, 'quarter', null);
}

/**
 * Latest Convexity composite conviction score.
 * @param {string} ticker Stock symbol
 * @return {number}
 * @customfunction
 */
function CVX_SCORE(ticker) {
  return _cvxEvaluateSingle('CVX.SCORE', ticker, null, 'annual', null);
}

/**
 * SEC 10-K/10-Q debt maturity ladder bucket or total principal.
 * @param {string} ticker Stock symbol
 * @param {string=} bucket "total_principal", "next_12m", "year_2", "year_3", "year_4", "year_5", "thereafter"
 * @return {number}
 * @customfunction
 */
function CVX_DEBT(ticker, bucket) {
  return _cvxEvaluateSingle('CVX.DEBT', ticker, bucket || 'total_principal', 'annual', null);
}
