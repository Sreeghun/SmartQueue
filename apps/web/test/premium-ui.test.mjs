import assert from 'node:assert/strict';
import test from 'node:test';
import { categoryScene, initials, monthCells, monthShift } from '../../../packages/premium-ui/index.ts';

test('category artwork uses only fixed local scene keys and never user-supplied paths', () => {
  for (const [value,expected] of [['Healthcare','care'],['Diagnostic centre','lab'],['Spa','spa'],['Beauty salon','salon'],['../../private.png','general'],['bank','general']]) assert.equal(categoryScene(value),expected);
});
test('profile fallback is initials, not a fabricated person or photo',()=>{
  assert.equal(initials('  Demo Doctor A '),'DD');assert.equal(initials(''),'?' );assert.equal(initials('సాయి కుమార్'),'సక');
});
test('civil calendar handles leap year and Monday-first alignment',()=>{
  const cells=monthCells('2028-02');assert.equal(cells[0],null);assert.equal(cells[1],'2028-02-01');assert.equal(cells.filter(Boolean).length,29);assert.equal(cells.length%7,0);assert.equal(monthCells('2027-02').filter(Boolean).length,28);
});
test('month navigation crosses year boundaries without shifting selected day',()=>{
  assert.equal(monthShift('2026-12',1),'2027-01');assert.equal(monthShift('2027-01',-1),'2026-12');assert.equal(monthCells('2026-12').filter(Boolean).at(-1),'2026-12-31');
});
