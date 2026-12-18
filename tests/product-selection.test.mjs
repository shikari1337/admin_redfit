import assert from 'node:assert/strict'
import test from 'node:test'
import {matchProductSkus} from '../src/lib/productSelection.ts'
import {runPooled} from '../src/lib/runPooled.ts'
test('reject ambiguous codes, preserve leading zeroes and deduplicate product IDs',()=>{
 const plan=matchProductSkus('018\n18\n018\nX\nunknown',[{sku:'018',_id:'1'},{sku:'18',_id:'2'},{sku:'X',_id:'3'},{sku:'X',_id:'4'}])
 assert.deepEqual([...plan.ids],['1','2']);assert.equal(plan.repeats,1);assert.deepEqual(plan.unresolved,['X','unknown'])
})
test('3778 synthetic SKUs, no dropped requests and up to four active at once',async()=>{
 const rows=Array.from({length:3778},(_,n)=>({_id:String(n),sku:'SKU'+n}))
 const plan=matchProductSkus(rows.map(r=>r.sku).join('\n'),rows)
 let current=0,peak=0
 const done=new Set()
 await runPooled([...plan.ids],4,async id=>{peak=Math.max(peak,++current);await Promise.resolve();current--;return id},id=>done.add(id))
 assert.equal(done.size,3778);assert.equal(peak,4)
})
