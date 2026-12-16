import {test} from 'node:test';
import assert from 'node:assert/strict';
import {applyChange, approvedEntries, guidance, suggestions, type Entry, type Change} from './brand-intelligence.ts';
const update = (rows:Entry[], action:Change) => applyChange(rows,action,'owner','2026-12-15T12:00:00Z');
const add = (rows:Entry[],value:string) => update(rows,{action:'add',item:{
    kind:'Fact',label:'Warranty',value,source:'Discovery',effective:'2026-10-01',
}});
test('conflicting warranty stays out of briefs until reviewed',()=>{
    const initial = add([], '10 years');
    assert.deepEqual(guidance(initial),[]);
    const approved = update(initial,{action:'approve',id:initial[0].id});
    const conflict = add(approved,'1 year');
    assert.deepEqual(guidance(conflict),[]);
    assert.deepEqual(guidance(update(conflict,{action:'reject',id:conflict[0].id})),guidance(approved));
    const next = update(conflict,{action:'approve',id:conflict[0].id});
    assert.equal(next[1].status,'Superseded');
    assert.equal(next[0].reviewer,'owner');
    assert.match(guidance(next).join(' '),/1 year/);
    assert.doesNotMatch(guidance(next).join(' '),/10 years/);
    assert.deepEqual(update(next,{action:'remove',id:next[0].id}),[next[1]]);
    assert.throws(()=>update(next,{action:'approve',id:next[0].id}));
});
test('feedback suggestions return themes without copying the source',()=>{
    const themes=suggestions('The technician was very honest.\nAn honest estimate for us.','Customer insight');
    assert.ok(themes.includes('Trust · 2 matching excerpts'));
    assert.doesNotMatch(themes.join(' '),/technician/);
});
test('website excerpts and voice stay separate',()=>{
    const sample='We offer a one-year warranty. We explain your options.';
    assert.match(suggestions(sample,'Fact')[0],/warranty/);
    assert.match(suggestions(sample,'Voice')[0],/directly/);
});

test('removing a rejected Discovery voice entry preserves the approved Discovery warranty',()=>{
    const initial = add([], '1 year');
    const approved = update(initial,{action:'approve',id:initial[0].id});
    const rows = update(approved,{action:'add',item:{
        kind:'Voice',label:'Tone',value:'Friendly',source:'Discovery',effective:'2026-10-01',
    }});
    const id = rows[0].id;
    const rejected = update(rows,{action:'reject',id});
    assert.deepEqual(update(rejected,{action:'remove',id}),approved);
    assert.deepEqual(approvedEntries(rejected),[{
        id:initial[0].id,kind:'Fact',label:'Warranty',value:'1 year',source:'Discovery',
        effective:'2026-10-01',status:'Approved',
    }]);
    assert.deepEqual(approvedEntries(add(rejected,'10 years')),[]);
});
