export const catalog = [
  ['GC=F','黄金期货','Gold · COMEX','commodity','USD','黄金','GC'],
  ['^GSPC','标普 500','S&P 500','index','USD','美股','SP'],
  ['^IXIC','纳斯达克综合','NASDAQ Composite','index','USD','美股','NQ'],
  ['000300.SS','沪深 300','CSI 300','index','CNY','A 股','沪'],
  ['^HSI','恒生指数','Hang Seng','index','HKD','港股','恒'],
  ['DX-Y.NYB','美元指数','US Dollar Index · DXY','macro','USD','美元','D$'],
  ['CNY=X','美元 / 人民币','USD / CNY','macro','CNY','汇率','¥'],
  ['^TNX','美债 10 年收益率','US Treasury · 10Y','macro','%','利率','10Y'],
  ['^IRX','美债 13 周收益率','US T-Bill · 13W','macro','%','利率','13W'],
  ['^VIX','VIX 波动率','CBOE Volatility Index','macro','点','风险','VIX'],
  ['CL=F','WTI 原油期货','WTI Crude Oil','commodity','USD','能源','WTI'],
  ['TLT','美国长期国债 ETF','iShares 20+ Year Treasury','etf','USD','债券','TLT'],
  ['SPY','标普 500 ETF','SPDR S&P 500 ETF Trust','etf','USD','美股','SPY'],
  ['GLD','黄金 ETF','SPDR Gold Shares','etf','USD','黄金','GLD'],
  ['AAPL','苹果','Apple Inc.','stock','USD','科技','A'],
  ['NVDA','英伟达','NVIDIA Corporation','stock','USD','科技','N'],
  ['MSFT','微软','Microsoft Corporation','stock','USD','科技','M'],
  ['600519.SS','贵州茅台','Kweichow Moutai','stock','CNY','消费','茅'],
  ['0700.HK','腾讯控股','Tencent Holdings','stock','HKD','科技','腾'],
  ['fund:110022','易方达消费行业股票','公募基金 · 110022','fund','CNY','消费','基'],
  ['fund:000311','景顺长城沪深300指数增强A','公募基金 · 000311','fund','CNY','指数增强','基'],
  ['fund:000216','华安黄金易ETF联接A','公募基金 · 000216','fund','CNY','黄金','基'],
  ['EURUSD=X','欧元 / 美元','EUR / USD','macro','USD','汇率','€'],
  ['JPY=X','美元 / 日元','USD / JPY','macro','JPY','汇率','円'],
].map(([symbol,name,en,type,currency,tag,icon])=>({symbol,name,en,type,currency,tag,icon}));
export const bySymbol = new Map(catalog.map(a=>[a.symbol,a]));
export const defaultSymbols = ['GC=F','^GSPC','^IXIC','000300.SS','^HSI','DX-Y.NYB','CNY=X','^TNX','^IRX','^VIX','CL=F','TLT'];
export function normalizeSymbol(value) {
  const s = String(value || '').trim();
  if (/^fund:\d{6}$/i.test(s)) return s.toLowerCase();
  if (/^\d{6}$/.test(s)) return 'fund:'+s;
  if (!/^[a-zA-Z0-9^][a-zA-Z0-9.^=\-]{0,29}$/.test(s)) throw new Error('请输入股票代码，或 fund: 加六位基金代码');
  return s.toUpperCase();
}
