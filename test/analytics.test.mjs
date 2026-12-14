import {test} from 'node:test';
import assert from 'node:assert/strict';
import {metrics,correlation,compareSeries,selectRange,trend} from '../public/analytics.js';
import {literal} from '../lib/data.mjs';
import {normalizeSymbol} from '../lib/catalog.mjs';
const pts=values=>values.map((v,i)=>({date:new Date(Date.UTC(2025,0,i+1)).toISOString().slice(0,10),close:v,adj:v}));
test('drawdown is peak-to-trough, annual volatility needs more than one return',()=>{
  const m=metrics(pts([100,120,90,100]));assert.equal(m.drawdown,-.25);assert.equal(m.r252,null);assert.ok(m.vol>0);assert.equal(metrics(pts([100,101])).vol,null);
});
test('adjusted price prevents a stock split creating a false loss or distorted moving average',()=>{
  const p=Array.from({length:260},(_,i)=>({date:new Date(Date.UTC(2025,0,i+1)).toISOString().slice(0,10),close:i<200?100:50,adj:50}));const m=metrics(p);assert.equal(m.r252,0);assert.equal(m.drawdown,0);assert.equal(m.ma200,50);assert.equal(m.vol,0);
});
test('correlation uses matched daily returns and respects minimum sample',()=>{
  const a=pts(Array.from({length:50},(_,i)=>100+Math.sin(i)*3+i));assert.ok(correlation(a,a).value>.99999);assert.equal(correlation(a,a.slice(0,10)).value,null);assert.equal(correlation(pts(Array(30).fill(100)),pts(Array(30).fill(100))).value,null);
});
test('comparison aligns dates before normalizing and does not fill missing days',()=>{
  const a={asset:{symbol:'A'},points:pts([10,11,12,13])},b={asset:{symbol:'B'},points:pts([20,22,24,26]).slice(1).filter((_,i)=>i!==1)};const r=compareSeries([a,b],'1M');assert.deepEqual(r.dates,['2025-01-02','2025-01-04']);assert.equal(r.series[0].points[0].value,0);assert.ok(Math.abs(r.series[0].points[1].value-(13/11-1)*100)<1e-9);
});
test('trend count is not emitted for insufficient long-term history',()=>{assert.equal(trend(metrics(pts([1,2,3]))).score,null);});
test('range includes preceding observation for a correct YTD baseline',()=>{
  const p=[{date:'2024-12-30'},{date:'2024-12-31'},{date:'2025-01-02'},{date:'2025-01-03'}];assert.equal(selectRange(p,'YTD')[0].date,'2024-12-31');
});
test('provider literals parse braces inside strings without executing code',()=>{
  const text='var X=[{"a":"x;]}\\\"","n":3}];var BAD=(()=>{throw 1})();';assert.deepEqual(literal(text,'X'),[{a:'x;]}"',n:3}]);assert.equal(literal(text,'BAD'),null);
});
test('codes are normalized and paths or shell text are rejected',()=>{
  assert.equal(normalizeSymbol('110022'),'fund:110022');assert.equal(normalizeSymbol('aapl'),'AAPL');assert.equal(normalizeSymbol('600519.SS'),'600519.SS');assert.throws(()=>normalizeSymbol('../etc/passwd'));assert.throws(()=>normalizeSymbol('AAPL;pwd'));
});
