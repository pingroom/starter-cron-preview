import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseExpression, validateInput, analyzeSchedule, cronPlan, previewInput, requestFor, hash, POLICY_HASH, LIMITS } from '../src/model.js';
import { CONFIG, id } from '../src/mock.js';
const example=JSON.parse(await readFile(new URL('../examples/cron.json',import.meta.url),'utf8'));
const input=(expression='* * * * *',from='2028-02-27T00:00:00Z',to='2028-03-03T00:00:00Z')=>({...structuredClone(example),from,to,rules:[{id:'rule-one',expression}]});
const one=(expression,choice='either',from,to)=>analyzeSchedule(input(expression,from,to),choice).rules[0];

test('parser expands inclusive ranges and set-unions repeated and overlapping values',()=>{
  const fields=parseExpression('1,1,2-4,3-5 0,23 1-31 1,12 0-6');
  assert.deepEqual(fields.minute,{unrestricted:false,values:[1,2,3,4,5]});assert.deepEqual(fields.hour.values,[0,23]);
  assert.equal(fields.dayOfMonth.unrestricted,false);assert.equal(fields.dayOfMonth.values.length,31);
  assert.equal(parseExpression('* * * * *').dayOfMonth.unrestricted,true);
});
test('unsupported dialects, malformed integers, commands and trailing suffixes are rejected',()=>{
  for(const expression of ['',null,{},'* * * *','* * * * * *','* * * * * echo hello','*/5 * * * *','0 0 * JAN MON','@daily','0 0 ? * 1','0 0 L * 1','0 0 * * 7','0 0 * * 0-7','60 * * * *','0 24 * * *','0 0 0 * *','0 0 * 0 *','0 0 32 * *','0 0 * 13 *','-1 * * * *','1e1 * * * *','1.0 * * * *','+1 * * * *','01 * * * *','0x10 * * * *','2-1 * * * *','1, * * * *',',1 * * * *','*,1 * * * *','1-* * * * *','9007199254740993 * * * *','0 '.repeat(4)+'0\n','0\t0 * * *',' 0 0 * * *','0  0 * * *','0 0 * * * ','0 0 * * *\u2028','0 0 * * *\0'])assert.throws(()=>parseExpression(expression),String(expression));
  assert.throws(()=>parseExpression(`${'1,'.repeat(49)}1 * * * *`),/96/);
});
test('either and both produce distinct documented restricted-day results',()=>{
  const either=analyzeSchedule(example,'either'),both=analyzeSchedule(example,'both');
  assert.equal(either.totalMatched,7);assert.equal(both.totalMatched,5);
  assert.deepEqual(either.rules[0].occurrences,['2028-02-28T09:00:00Z','2028-02-29T09:00:00Z']);assert.deepEqual(both.rules[0].occurrences,[]);
  assert.deepEqual(either.rules.slice(1),both.rules.slice(1));
});
test('literal wildcard defers to the other day field while a numeric full range stays restricted',()=>{
  assert.equal(one('0 0 * * 1','either').matchCount,1);
  assert.equal(one('0 0 1-31 * 1','either').matchCount,5);
  assert.equal(one('0 0 1-31 * 1','both').matchCount,1);
  assert.equal(one('0 0 29 * *','either').matchCount,1);
  assert.equal(one('0 0 29 * 0-6','either').matchCount,5);
  assert.equal(one('0 0 29 * 0-6','both').matchCount,1);
  assert.equal(one('0 0 * * *','either').matchCount,5);assert.equal(one('0 0 * * *','both').matchCount,5);
});
test('impossible February31 can still match weekday under OR but not AND',()=>{
  const from='2028-02-01T00:00:00Z',to='2028-03-01T00:00:00Z';
  assert.equal(one('0 0 31 2 *','either',from,to).matchCount,0);
  assert.equal(one('0 0 31 2 1','either',from,to).matchCount,4);
  assert.equal(one('0 0 31 2 1','both',from,to).matchCount,0);
});
test('Gregorian leap year2000 is included and nonleap2001 has no February29',()=>{
  const a=one('0 0 29 2 *','both','2000-02-01T00:00:00Z','2000-03-01T00:00:00Z');assert.deepEqual(a.occurrences,['2000-02-29T00:00:00Z']);
  assert.equal(one('0 0 29 2 *','either','2001-02-01T00:00:00Z','2001-03-01T00:00:00Z').matchCount,0);
});
test('month end and year rollover use the actual calendar without invented dates',()=>{
  assert.deepEqual(one('59 23 30,31 * *','both','2028-04-29T00:00:00Z','2028-05-02T00:00:00Z').occurrences,['2028-04-30T23:59:00Z']);
  assert.deepEqual(one('0 0 1 1 *','both','2027-12-31T23:59:00Z','2028-01-01T00:01:00Z').occurrences,['2028-01-01T00:00:00Z']);
});
test('month, hour and minute predicates remain required even when a day matches OR',()=>{
  assert.equal(one('30 9 29 3 2','either','2028-02-29T09:29:00Z','2028-02-29T09:31:00Z').matchCount,0);
  assert.deepEqual(one('30 9 29 2 2','either','2028-02-29T09:29:00Z','2028-02-29T09:31:00Z').occurrences,['2028-02-29T09:30:00Z']);
});
test('Sunday is0 and Saturday is6, and duplicate rule timestamps remain separate',()=>{
  assert.deepEqual(one('0 0 * * 0').occurrences,['2028-02-27T00:00:00Z']);
  const source=input('0 0 * * *','2028-02-26T00:00:00Z','2028-02-27T00:00:00Z');source.rules=[{id:'a',expression:'0 0 * * 6'},{id:'b',expression:'0 0 * * 6'}];
  const result=analyzeSchedule(source,'either');assert.equal(result.totalMatched,2);assert.equal(result.rules.length,2);
});
test('window includes from and excludes to, including one-minute windows',()=>{
  assert.deepEqual(one('* * * * *','both','2099-12-31T23:58:00Z','2099-12-31T23:59:00Z').occurrences,['2099-12-31T23:58:00Z']);
  const result=analyzeSchedule(input('* * * * *','2000-01-01T00:00:00Z','2000-01-01T00:02:00Z'),'either');
  assert.equal(result.window.minutes,2);assert.equal(result.window.bounds,'[from,to)');assert.equal(result.window.coverage,'complete');
});
test('invalid dates, timezone offsets, fractional seconds and empty or excessive windows fail',()=>{
  for(const from of ['1999-12-31T23:59:00Z','2100-02-29T00:00:00Z','2027-02-29T00:00:00Z','2028-02-30T00:00:00Z','2028-04-31T00:00:00Z','2028-13-01T00:00:00Z','2028-01-00T00:00:00Z','2028-02-27T24:00:00Z','2028-02-27T00:60:00Z','2028-02-27T00:00:60Z','2028-02-27T00:00:01Z','2028-02-27T00:00:00.000Z','2028-02-27T00:00:00+00:00','2028-02-27T00:00:00Z\n'])assert.throws(()=>validateInput({...input(),from}),from);
  for(const to of ['2028-02-27T00:00:00Z','2028-02-26T00:00:00Z','2028-03-29T00:01:00Z','2100-01-01T00:00:00Z'])assert.throws(()=>validateInput({...input(),to}),to);
});
test('the earliest256 cap never stops complete-window counting',()=>{
  const result=one('* * * * *','either','2000-01-01T00:00:00Z','2000-02-01T00:00:00Z');
  assert.equal(result.matchCount,44640);assert.equal(result.returnedCount,256);assert.equal(result.omittedCount,44384);assert.equal(result.truncated,true);
  assert.equal(result.occurrences[0],'2000-01-01T00:00:00Z');assert.equal(result.occurrences.at(-1),'2000-01-01T04:15:00Z');
  const exact=one('* * * * *','either','2000-01-01T00:00:00Z','2000-01-01T04:16:00Z');assert.equal(exact.matchCount,256);assert.equal(exact.truncated,false);assert.equal(exact.omittedCount,0);
});
test('duplicate IDs, sparse arrays, extra keys and unsupported shape fail',()=>{
  for(const mutate of [x=>{x.rules=[];},x=>{x.rules=Array.from({length:9},(_,i)=>({id:`r${i}`,expression:'* * * * *'}));},x=>{x.rules.push(x.rules[0]);},x=>{x.rules=new Array(1);},x=>{x.rules[0].command='echo hello';},x=>{x.timezone='UTC';},x=>{x.rules[0].id='a'.repeat(25);},x=>{x.title='bad\nline';},x=>{x.context='bad\u200b';},x=>{x.scheduleId='bad\n';}]){const x=input();mutate(x);assert.throws(()=>validateInput(x));}
});
test('input and output are detached and policy/source hashes bind the fixed interpretation',()=>{
  const x=input(),before=structuredClone(x),a=analyzeSchedule(x,'either');assert.deepEqual(x,before);assert.equal(a.sourceHash,hash(x));assert.equal(a.rulesHash,hash(x.rules));assert.equal(a.policyHash,POLICY_HASH);
  a.rules[0].occurrences[0]='changed';assert.deepEqual(x,before);assert.equal(a.schedulerChanged,false);assert.equal(a.commandsExecuted,false);
  assert.notEqual(hash({...x,to:'2028-03-04T00:00:00Z'}),a.sourceHash);
});
test('Unknown and missing choice withhold analysis, and unsupported choices fail',()=>{
  assert.deepEqual(cronPlan(input(),null),{status:'incomplete',analysis:null});assert.deepEqual(cronPlan(input(),'unknown'),{status:'unknown',analysis:null});
  for(const choice of [undefined,'OR','Both','either\n',0,{},false]){assert.throws(()=>cronPlan(input(),choice));assert.throws(()=>analyzeSchedule(input(),choice));}
});
test('Question sends source references and convention meaning while expressions and window stay local',()=>{
  const x=input('7 3 17 4 2'),q=requestFor(x,CONFIG,'convention',id(1));
  assert.equal(q.data.rules_hash,hash(x.rules));assert.equal(q.data.input_hash,hash(x));assert.match(q.prompt,/Literal \* defers/);assert.ok(q.prompt.includes(hash(x).slice(0,12)));
  assert.ok(!JSON.stringify(q).includes(x.rules[0].expression));assert.ok(!JSON.stringify(q).includes(x.from));assert.equal(q.target_user_id,CONFIG.participant.id);assert.equal(q.ttl,900);
  assert.deepEqual(q.options.map(x=>x.value),['either','both','unknown']);assert.deepEqual(previewInput(x,CONFIG).source,x);
  const maximal={...x,scheduleId:'s'.repeat(40),title:'t'.repeat(40),context:'c'.repeat(80)};assert.ok(requestFor(maximal,CONFIG,'convention',id(1)).prompt.length<=500);
});
test('adjacent window partition preserves uncapped occurrence count and ordering',()=>{
  for(const expression of ['0,15,30,45 0-23 * * *','3 4 28-31 * 0,2,4','0 0 * 2 1-5'])for(const mode of ['either','both']){
    const from='2028-02-27T00:00:00Z',middle='2028-02-29T00:00:00Z',to='2028-03-03T00:00:00Z';
    const all=one(expression,mode,from,to),left=one(expression,mode,from,middle),right=one(expression,mode,middle,to);
    assert.equal(all.matchCount,left.matchCount+right.matchCount);assert.deepEqual(all.occurrences,[...left.occurrences,...right.occurrences].slice(0,LIMITS.occurrencesPerRule));
  }
});
