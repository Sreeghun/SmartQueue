import {test} from 'node:test';
import assert from 'node:assert/strict';
import {appointmentQrMode,validAppointmentQr} from '../../../../packages/schedule-client/appointment-qr.ts';

test('business midnight switches a future appointment to the short check-in flow',()=>{
  const booking={source:'self',status:'confirmed',slot:{allocation:'appointment',starts_at:'2026-12-11T07:30:00Z',timezone:'Asia/Kolkata'}};
  assert.equal(appointmentQrMode(booking,Date.parse('2026-12-10T18:29:59Z')),'appointment-day');
  assert.equal(appointmentQrMode(booking,Date.parse('2026-12-10T18:30:00Z')),'now');
  assert.equal(appointmentQrMode(booking,Date.parse('2026-12-11T18:30:00Z')),null);
  assert.equal(appointmentQrMode({...booking,status:'cancelled'},Date.parse('2026-12-10T18:29:59Z')),null);
});

test('each QR mode fails closed on unexpected timing and format',()=>{
  const code='Appointment '+'A'.repeat(43);
  const now=Date.parse('2026-12-10T00:00:00Z');
  const advance={code,valid_from:'2026-12-10T18:30:00Z',expires_at:'2026-12-11T18:30:00Z'};
  assert.equal(validAppointmentQr(advance,now,'appointment-day'),true);
  assert.equal(validAppointmentQr(advance,now,'now'),false);
  assert.equal(validAppointmentQr({...advance,expires_at:'2026-12-12T18:30:00Z'},now,'appointment-day'),false);
  assert.equal(validAppointmentQr({...advance,valid_from:'not-a-time'},now,'appointment-day'),false);
  assert.equal(validAppointmentQr({...advance,code:'not-a-token'},now,'appointment-day'),false);
  assert.equal(validAppointmentQr({code,expires_at:'2026-12-10T00:05:00Z'},now,'now'),true);
});
