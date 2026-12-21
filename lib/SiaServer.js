'use strict';

/*
 * Minimal SIA (DC-03, level 3, unencrypted) receiver for Honeywell Galaxy panels.
 * The panel's Ethernet module connects to this server and reports events
 * (set / unset / alarm / zone open / faults). Based on the SIA handling in
 * SIA2MQTT4HA (https://github.com/moqwerty/SIA2MQTT4HA, MIT License, Copyright (c) 2021-2025 666djb).
 */

const net = require('net');
const { EventEmitter } = require('events');

const FC = {
  END_OF_DATA: 0x30,
  ACK: 0x38,
  ACCOUNT_ID: 0x23,
  NEW_EVENT: 0x4e,
  OLD_EVENT: 0x4f,
  ASCII: 0x41,
};

// SIA event code → meaning
const SET_STATES = {
  OA: 'disarmed', OG: 'disarmed', OP: 'disarmed', BC: 'disarmed', OR: 'disarmed', RR: 'disarmed',
  CA: 'armed', CL: 'armed',
  CG: 'partially_armed', CP: 'partially_armed', CN: 'partially_armed',
};
const ALARM_ON = ['BA', 'BF', 'BL', 'BV', 'CT', 'FA', 'FV', 'PA'];
const ALARM_OFF = ['PR', 'OA', 'OG', 'OP', 'BC', 'OR', 'RR', 'CA', 'CL', 'CG', 'CP', 'CN'];
const TEXTS = {
  OA: 'Unset', OG: 'Unset', OP: 'Unset', BC: 'Alarm cancelled', OR: 'Alarm reset',
  CA: 'Full set', CL: 'Full set', CG: 'Part set', CP: 'Part set', CN: 'Night set',
  BV: 'Alarm confirmed', BA: 'Intruder alarm', BF: 'Intruder alarm', BL: 'Intruder alarm', CT: 'Entry timeout',
  BT: 'Sensor fault', BJ: 'Sensor restored', AT: 'Mains fault', AR: 'Mains restored',
  YT: 'Battery fault', YR: 'Battery restored', FA: 'Fire alarm', FV: 'Fire alarm confirmed', FR: 'Fire alarm restored',
  LT: 'Comms fault', YC: 'Comms fault', LR: 'Comms restored', YK: 'Comms restored',
  PA: 'Panic alarm', PR: 'Panic alarm restored', RR: 'System boot', TA: 'Tamper', TR: 'Tamper restored',
  RX: 'Manual test', RP: 'Automatic test', LB: 'Engineer access', LX: 'Engineer exit', RS: 'Remote access',
  RO: 'Zone open', RC: 'Zone closed',
};

function block(funcCode, data = '') {
  const payload = Buffer.from(data, 'latin1');
  const buf = Buffer.alloc(payload.length + 3);
  buf[0] = 0x40 + payload.length;
  buf[1] = funcCode;
  payload.copy(buf, 2);
  let parity = 0xff;
  for (let i = 0; i < buf.length - 1; i++) parity ^= buf[i];
  buf[buf.length - 1] = parity;
  return buf;
}

/** Parse "ti12:34/ri1/id001/BA1001" style event data. */
function parseEvent(data) {
  const parts = data.split('/');
  if (parts.length < 2 || !parts[0].startsWith('ti')) return null;
  const ev = { time: parts[0].slice(2, 7), group: '', user: '', peripheral: '', code: '', zone: '' };
  for (const p of parts.slice(1, -1)) {
    const key = p.slice(0, 2);
    if (key === 'ri') ev.group = p.slice(2);
    else if (key === 'id') ev.user = p.slice(2);
    else if (key === 'pi') ev.peripheral = p.slice(2);
  }
  const last = parts[parts.length - 1];
  ev.code = last.slice(0, 2);
  if (ev.code !== ev.code.toUpperCase() || ev.code.length !== 2) return null;
  ev.zone = last.slice(2).trim();
  return ev;
}

function interpret(ev) {
  return {
    ...ev,
    description: TEXTS[ev.code] || `Event ${ev.code}`,
    setState: SET_STATES[ev.code] || null,
    alarm: ALARM_ON.includes(ev.code) ? true : (ALARM_OFF.includes(ev.code) ? false : null),
    zoneOpen: ev.code === 'RO' ? true : (ev.code === 'RC' ? false : null),
  };
}

class SiaServer extends EventEmitter {

  constructor({ port = 10002, log = () => {} } = {}) {
    super();
    this.port = port;
    this.log = log;
    this.server = null;
  }

  start() {
    return new Promise((resolve, reject) => {
      this.server = net.createServer(socket => this._handle(socket));
      this.server.once('error', reject);
      this.server.listen(this.port, () => {
        this.log(`SIA receiver listening on port ${this.port}`);
        resolve();
      });
    });
  }

  stop() {
    if (this.server) this.server.close();
    this.server = null;
  }

  _handle(socket) {
    let buffer = Buffer.alloc(0);
    let account = '';
    let event = null;
    socket.setTimeout(60000, () => socket.destroy());
    socket.on('error', err => this.log('SIA socket error', err.message));

    socket.on('data', data => {
      buffer = Buffer.concat([buffer, data]);
      while (buffer.length >= 3) {
        const len = (buffer[0] & 0x3f) + 3;
        if (buffer.length < len) break;
        const raw = buffer.slice(0, len);
        buffer = buffer.slice(len);

        let parity = 0xff;
        for (const b of raw) parity ^= b;
        if (parity !== 0) {
          this.log('SIA parity error — is report encryption disabled on the panel?');
          socket.destroy();
          return;
        }

        const func = raw[1];
        const text = raw.slice(2, len - 1).toString('latin1');
        switch (func) {
          case FC.ACCOUNT_ID:
            account = text;
            break;
          case FC.NEW_EVENT:
          case FC.OLD_EVENT:
            event = parseEvent(text);
            break;
          case FC.ASCII:
            if (event) {
              const ev = interpret({ ...event, account, text: text.trim().replace(/ +/g, ' ') });
              this.log('SIA event', JSON.stringify(ev));
              this.emit('event', ev);
              event = null;
            }
            break;
          case FC.END_OF_DATA:
            if (event) { // event without ASCII text
              const ev = interpret({ ...event, account, text: '' });
              this.emit('event', ev);
              event = null;
            }
            break;
          default:
            break;
        }
        socket.write(block(FC.ACK));
      }
    });
  }
}

module.exports = { SiaServer, parseEvent, interpret, block };
