import assert from "node:assert/strict";
import {test} from "node:test";
import {homeAppointment} from "../lib/home-appointment.ts";

const visit=(id,status,starts_at)=>({id,status,slot:{starts_at}});
test("Home prioritizes service already underway, then checked-in visits, then the first confirmed time",()=>{
  const later=visit("later","confirmed","2026-12-12T11:00:00Z");
  const next=visit("next","confirmed","2026-12-12T10:00:00Z");
  const checked=visit("checked","checked_in","2026-12-12T10:10:00Z");
  const serving=visit("serving","serving","2026-12-12T10:20:00Z");
  const rows=[later,checked,serving,next];
  assert.equal(homeAppointment(rows),serving);
  assert.deepEqual(rows,[later,checked,serving,next]);
  assert.equal(homeAppointment([later,checked,next]),checked);
  assert.equal(homeAppointment([later,next]),next);
});
test("Home ignores terminal visits and resolves equal starts consistently",()=>{
  const a=visit("a","confirmed","2026-12-12T10:00:00Z");
  const b=visit("b","confirmed","2026-12-12T10:00:00Z");
  const cancelled=visit("cancelled","cancelled","2026-12-12T09:00:00Z");
  const invalid=visit("invalid","confirmed","not a timestamp");
  assert.equal(homeAppointment([invalid,b,cancelled,a]),a);
  assert.equal(homeAppointment([cancelled]),undefined);
});
