const express = require('express');
const axios = require('axios');
const NodeCache = require('node-cache');
const router = express.Router();

const cache = new NodeCache({ stdTTL: 86400 });

const ZILLOW_CSV_URL = 'https://files.zillowstatic.com/research/public_csvs/zhvi/Metro_zhvi_uc_sfrcondo_tier_0.33_0.67_sm_sa_month.csv';
const FRED_BASE = 'https://api.stlouisfed.org/fred/series/observations';

async function getZillowData(metro) {
  const cacheKey = `zillow_${metro || 'all'}`;
  const cached = cache.get(cacheKey);
  if (cached) return cached;

  const { data: csvText } = await axios.get(ZILLOW_CSV_URL, { timeout: 30000, responseType: 'text' });
  const lines = csvText.split('\n').filter(l => l.trim());
  const headers = lines[0].split(',');

  // Date columns start after the metadata columns (RegionID, SizeRank, RegionName, RegionType, StateName, State, City, Metro, CountyName)
  const metaCount = 9;
  const dateHeaders = headers.slice(metaCount);
  // Get last 12 date columns
  const last12Dates = dateHeaders.slice(-12);
  const last12Indices = last12Dates.map((_, i) => metaCount + dateHeaders.length - 12 + i);

  let targetRow = null;
  if (metro) {
    const metroLower = metro.toLowerCase();
    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(',');
      const regionName = cols[2] || '';
      if (regionName.toLowerCase().includes(metroLower)) {
        targetRow = cols;
        break;
      }
    }
  }

  if (!targetRow && metro) {
    throw new Error(`Metro "${metro}" not found in Zillow data`);
  }

  let result;
  if (targetRow) {
    const history = last12Dates.map((date, i) => ({
      date: date.trim(),
      value: parseFloat(targetRow[last12Indices[i]]) || null
    })).filter(h => h.value !== null);

    const current = history[history.length - 1]?.value;
    const yearAgo = history[0]?.value;
    const yoyChange = (current && yearAgo) ? ((current - yearAgo) / yearAgo * 100).toFixed(2) : null;

    result = {
      type: 'metro',
      metro: targetRow[2],
      state: targetRow[5],
      city: targetRow[6],
      current_value: current,
      yoy_change_pct: yoyChange ? parseFloat(yoyChange) : null,
      history,
      source: 'Zillow ZHVI (Single-Family+Condo, Middle Tier)'
    };
  } else {
    // Return national summary: aggregate (use first row as placeholder)
    result = null;
  }

  cache.set(cacheKey, result);
  return result;
}

async function getFredNational(limit = 12) {
  const cacheKey = `fred_mspus_${limit}`;
  const cached = cache.get(cacheKey);
  if (cached) return cached;

  const FRED_KEY = process.env.FRED_API_KEY;
  if (!FRED_KEY) throw new Error('FRED_API_KEY not configured');

  const { data } = await axios.get(FRED_BASE, {
    params: {
      series_id: 'MSPUS',
      api_key: FRED_KEY,
      file_type: 'json',
      limit,
      sort_order: 'desc'
    },
    timeout: 15000
  });

  const obs = (data.observations || []).filter(o => o.value !== '.');
  const history = obs.map(o => ({ date: o.date, value: parseFloat(o.value) })).reverse();
  const current = history[history.length - 1]?.value;
  const yearAgo = history[0]?.value;
  const yoyChange = (current && yearAgo) ? ((current - yearAgo) / yearAgo * 100).toFixed(2) : null;

  const result = {
    type: 'national',
    current_value: current,
    yoy_change_pct: yoyChange ? parseFloat(yoyChange) : null,
    history,
    source: 'FRED MSPUS (Median Sales Price of Houses Sold)'
  };

  cache.set(cacheKey, result);
  return result;
}

router.get('/', async (req, res) => {
  try {
    const { metro, state, type = 'national', limit = 12 } = req.query;

    if (metro) {
      // Metro-level data from Zillow
      const data = await getZillowData(metro);
      return res.json({ success: true, ...data });
    }

    if (state) {
      // State-level: scan Zillow for state rows
      const cacheKey = `zillow_state_${state.toUpperCase()}`;
      const cached = cache.get(cacheKey);
      if (cached) return res.json({ success: true, ...cached });

      const { data: csvText } = await axios.get(ZILLOW_CSV_URL, { timeout: 30000, responseType: 'text' });
      const lines = csvText.split('\n').filter(l => l.trim());
      const headers = lines[0].split(',');
      const metaCount = 9;
      const dateHeaders = headers.slice(metaCount);
      const last12Dates = dateHeaders.slice(-12);
      const last12Indices = last12Dates.map((_, i) => metaCount + dateHeaders.length - 12 + i);

      const stateUpper = state.toUpperCase();
      const metros = [];
      for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split(',');
        if ((cols[5] || '').toUpperCase() === stateUpper) {
          const history = last12Dates.map((date, j) => ({
            date: date.trim(),
            value: parseFloat(cols[last12Indices[j]]) || null
          })).filter(h => h.value !== null);
          if (history.length > 0) {
            metros.push({
              metro: cols[2],
              city: cols[6],
              current_value: history[history.length - 1]?.value,
              history
            });
          }
        }
      }

      const result = {
        type: 'state',
        state: stateUpper,
        metro_count: metros.length,
        metros,
        source: 'Zillow ZHVI'
      };
      cache.set(cacheKey, result);
      return res.json({ success: true, ...result });
    }

    // National data from FRED
    const data = await getFredNational(parseInt(limit) || 12);
    return res.json({ success: true, ...data });
  } catch (err) {
    console.error('[prices]', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
