'use strict';

/*
 * Client for the "MTech" remote-control protocol that the GX Remote Control app
 * uses to talk to a Honeywell Galaxy Flex panel via its Ethernet module (TCP 10001).
 *
 * Ported to plain JavaScript from SIA2MQTT4HA (src/mtech/mtechClient.ts),
 * https://github.com/moqwerty/SIA2MQTT4HA — MIT License, Copyright (c) 2021-2025 666djb.
 *
 * Flow per command (the connection is NOT kept open, so the GX Remote app keeps working):
 *   1. "presentation" packet                    → panel replies
 *   2. send our RSA-1024 public key (e = 3)     → panel replies with an RSA-encrypted AES-128 key
 *   3. everything after that is AES-128-ECB in 16-byte blocks
 *   4. log in with user PIN + user index
 *   5. send arm / disarm command, wait for the panel's acknowledgement
 */

const net = require('net');
const crypto = require('crypto');

const ADDR_CLIENT = 0x00;
const XOR_KEY = Buffer.from([0xb5, 0x37, 0x12, 0xd6, 0xe4, 0x77, 0x86, 0x93]);
const HELLO_DATA = Buffer.from([0x18, 0x00, 0x07]);

// Arm types used by the panel
const ACTIONS = {
  arm_away: 0x01, // Full set
  arm_home: 0x02, // Part set
  arm_night: 0x03, // Night set
  disarm: null,
};

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function xorCode(data) {
  return Buffer.from(data.map((b, i) => b ^ XOR_KEY[i % 8]));
}

function checksum(data) {
  let sum = 0xaa;
  for (const b of data) {
    sum += b;
    if (sum > 0xff) sum = (sum + 1) & 0xff;
  }
  return sum & 0xff;
}

function buildPacket(addr, func, rawData) {
  const body = Buffer.concat([Buffer.from([addr, func]), xorCode(rawData)]);
  return Buffer.concat([body, Buffer.from([checksum(body)])]);
}

function parsePacket(raw) {
  return { addr: raw[0], func: raw[1], data: xorCode(raw.slice(2, raw.length - 1)) };
}

function reverse(buf) {
  return Buffer.from(buf).reverse();
}

function rsaModulus(derPkcs1) {
  let o = 0;
  if (derPkcs1[o] === 0x30) {
    o++;
    o += (derPkcs1[o] & 0x80) ? 1 + (derPkcs1[o] & 0x7f) : 1;
  }
  if (derPkcs1[o] !== 0x02) throw new Error('RSA key parse error');
  o++;
  let len;
  if (derPkcs1[o] & 0x80) {
    const n = derPkcs1[o] & 0x7f;
    len = 0;
    for (let i = 0; i < n; i++) len = (len << 8) | derPkcs1[++o];
    o++;
  } else {
    len = derPkcs1[o++];
  }
  let mod = derPkcs1.slice(o, o + len);
  if (mod[0] === 0x00 && mod.length === 129) mod = mod.slice(1);
  return mod;
}

class MTechSession {

  constructor({ host, port = 10001, pin, userIndex = 1, log = () => {}, timeout = 10000 }) {
    if (!host) throw new Error('No IP address configured');
    if (!pin) throw new Error('No PIN configured');
    this.host = host;
    this.port = Number(port) || 10001;
    this.pin = String(pin);
    this.userIndex = Number(userIndex) || 1;
    this.log = log;
    this.timeout = timeout;

    this.socket = null;
    this.aesKey = null;
    this.rx = Buffer.alloc(0);
    this.plain = Buffer.alloc(0);
    this.queue = [];
    this.waiter = null;
  }

  // ── transport ────────────────────────────────────────────────────────────

  connect() {
    return new Promise((resolve, reject) => {
      const socket = net.createConnection({ host: this.host, port: this.port });
      socket.setNoDelay(true);
      const timer = setTimeout(() => {
        socket.destroy();
        reject(new Error(`Could not connect to ${this.host}:${this.port} (timeout)`));
      }, this.timeout);
      socket.once('connect', () => {
        clearTimeout(timer);
        resolve();
      });
      socket.once('error', err => {
        clearTimeout(timer);
        this._fail(err);
        reject(err);
      });
      socket.on('data', data => this._onData(data));
      socket.on('close', () => this._fail(new Error('Connection closed by panel')));
      this.socket = socket;
    });
  }

  close() {
    if (this.socket) this.socket.destroy();
    this.socket = null;
  }

  _fail(err) {
    if (this.waiter) {
      const { reject } = this.waiter;
      this.waiter = null;
      reject(err);
    }
  }

  _deliver(msg) {
    if (this.waiter) {
      const { resolve } = this.waiter;
      this.waiter = null;
      resolve(msg);
    } else {
      this.queue.push(msg);
    }
  }

  _onData(data) {
    if (!this.aesKey) {
      // Handshake phase: one TCP chunk = one message
      this._deliver(data);
      return;
    }
    // Encrypted phase: decrypt 16-byte blocks, then cut into [len][packet] messages
    this.rx = Buffer.concat([this.rx, data]);
    const whole = this.rx.length - (this.rx.length % 16);
    if (whole === 0) return;
    this.plain = Buffer.concat([this.plain, this._aes(false, this.rx.slice(0, whole))]);
    this.rx = this.rx.slice(whole);

    while (this.plain.length >= 16) {
      const len = this.plain[0];
      const frame = Math.ceil((len + 1) / 16) * 16;
      if (len === 0) { // padding / keep-alive
        this.plain = this.plain.slice(16);
        continue;
      }
      if (this.plain.length < frame) break;
      this._deliver(parsePacket(this.plain.slice(1, 1 + len)));
      this.plain = this.plain.slice(frame);
    }
  }

  receive(ms = this.timeout) {
    if (this.queue.length) return Promise.resolve(this.queue.shift());
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiter = null;
        reject(new Error(`No answer from panel within ${ms} ms`));
      }, ms);
      this.waiter = {
        resolve: v => { clearTimeout(timer); resolve(v); },
        reject: e => { clearTimeout(timer); reject(e); },
      };
    });
  }

  async drain(ms) {
    const out = [];
    for (;;) {
      try {
        out.push(await this.receive(ms));
      } catch (e) {
        return out;
      }
    }
  }

  _aes(encrypt, data) {
    const c = encrypt
      ? crypto.createCipheriv('aes-128-ecb', this.aesKey, null)
      : crypto.createDecipheriv('aes-128-ecb', this.aesKey, null);
    c.setAutoPadding(false);
    return Buffer.concat([c.update(data), c.final()]);
  }

  send(func, data) {
    const pkt = buildPacket(ADDR_CLIENT, func, data);
    if (!this.aesKey) {
      this.socket.write(pkt);
      return;
    }
    const frame = Buffer.alloc(Math.ceil((pkt.length + 1) / 16) * 16, 0);
    frame[0] = pkt.length;
    pkt.copy(frame, 1);
    this.socket.write(this._aes(true, frame));
  }

  // ── protocol ─────────────────────────────────────────────────────────────

  async handshake() {
    await sleep(300);
    this.send(0x05, HELLO_DATA);
    await this.receive();

    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 1024,
      publicExponent: 3,
      publicKeyEncoding: { type: 'pkcs1', format: 'der' },
      privateKeyEncoding: { type: 'pkcs1', format: 'der' },
    });

    // The panel uses little-endian byte order for RSA numbers
    const modLE = reverse(rsaModulus(Buffer.from(publicKey)));
    const ppk = Buffer.alloc(131);
    ppk[0] = 0x01; ppk[1] = 0x00; ppk[2] = 0x01;
    modLE.copy(ppk, 3);
    this.send(0x08, ppk);

    const reply = parsePacket(await this.receive());
    if (reply.data.length < 128) throw new Error('Unexpected key exchange reply from panel');
    const decrypted = crypto.privateDecrypt(
      {
        key: crypto.createPrivateKey({ key: Buffer.from(privateKey), format: 'der', type: 'pkcs1' }),
        padding: crypto.constants.RSA_NO_PADDING,
      },
      reverse(reply.data.slice(0, 128)),
    );
    this.aesKey = reverse(decrypted).slice(20, 36);
  }

  async login() {
    const pin = Buffer.from(this.pin, 'ascii');

    const userPin = Buffer.alloc(pin.length + 5);
    userPin[0] = pin.length + 2;
    userPin[1] = 0xbe; userPin[2] = 0x00; userPin[3] = 0x01;
    userPin[4] = pin.length + 1;
    pin.copy(userPin, 5);
    this.send(0x06, userPin);
    await sleep(100);

    this.send(0x06, Buffer.from([0x01, 0xbe, 0x00, 0x02, pin.length]));
    await sleep(100);

    this.send(0x06, Buffer.from([0x02, 0xbe, 0x00, 0x03, (this.userIndex >> 8) & 0xff, this.userIndex & 0xff]));
    await sleep(100);

    // Connection password: empty
    this.send(0x06, Buffer.from([0x02, 0xbe, 0x00, 0x04, 0x01]));
    await sleep(300);
    await this.drain(500);

    this.send(0x05, Buffer.from([0xbe, 0x00, 0x00])); // fetch auth result
    const result = await this.drain(1500);
    result.forEach(p => this.log(`auth reply func=0x${p.func.toString(16)} data=${p.data.toString('hex')}`));
    await sleep(300);
    return result;
  }

  async command(action, group = 0x00) {
    if (!(action in ACTIONS)) throw new Error(`Unknown action ${action}`);
    if (action === 'disarm') {
      this.send(0x06, Buffer.from([0x01, 0xc0, 0x00, 0x00, group]));
    } else {
      this.send(0x06, Buffer.from([0x02, 0xbf, 0x00, 0x00, group, ACTIONS[action]]));
    }
    for (let i = 0; i < 5; i++) {
      let p;
      try {
        p = await this.receive(3000);
      } catch (e) {
        break;
      }
      this.log(`command reply func=0x${p.func.toString(16)} data=${p.data.toString('hex')}`);
      if (p.func === 0x85 || p.func === 0x86) return p;
    }
    return null;
  }
}

/**
 * Connect, log in, run one action (or none, for a connection test), disconnect.
 */
async function runOnce(options, action) {
  const session = new MTechSession(options);
  try {
    await session.connect();
    await session.handshake();
    await session.login();
    if (action) return await session.command(action, options.group || 0x00);
    return null;
  } finally {
    session.close();
  }
}

// The panel refuses a new connection for a short while after the previous one
// closed (and while the GX Remote app is connected), so retry a few times.
async function runCommand(options, action, { attempts = 5, delay = 1500 } = {}) {
  for (let i = 1; ; i++) {
    try {
      return await runOnce(options, action);
    } catch (err) {
      const busy = err.code === 'ECONNREFUSED' || err.code === 'ECONNRESET';
      if (!busy || i >= attempts) throw err;
      if (options.log) options.log(`Panel busy (${err.code}), retry ${i}/${attempts - 1}`);
      await sleep(delay);
    }
  }
}

module.exports = { MTechSession, runCommand, ACTIONS };
