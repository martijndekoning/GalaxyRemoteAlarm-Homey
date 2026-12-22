'use strict';

const Homey = require('homey');
const { SiaServer } = require('./lib/SiaServer');

const SIA_PORT = 10002;

module.exports = class GalaxyApp extends Homey.App {

  async onInit() {
    this.logMax = 50;
    this.logEntries = this.homey.settings.get('log_entries') || [];

    this.eventTrigger = this.homey.flow.getDeviceTriggerCard('event_received');
    this.zoneTrigger = this.homey.flow.getDeviceTriggerCard('zone_changed');

    this.sia = new SiaServer({ port: SIA_PORT, log: (...a) => this.log(...a) });
    this.sia.on('event', ev => this.onSiaEvent(ev));
    try {
      await this.sia.start();
    } catch (err) {
      this.error(`Could not start SIA receiver on port ${SIA_PORT}:`, err.message);
    }
  }

  async onUninit() {
    if (this.sia) this.sia.stop();
  }

  onSiaEvent(ev) {
    const devices = this.homey.drivers.getDriver('galaxy').getDevices();
    for (const device of devices) {
      const account = device.getSetting('sia_account');
      if (account && ev.account && account !== ev.account) continue;
      device.onSiaEvent(ev).catch(err => this.error(err));
    }
    this.pushLog('event', `${ev.time} ${ev.text || ev.description}`.trim());
  }

  /** Append an entry to the in-app log (unless logging is switched off on the settings page). */
  pushLog(kind, text) {
    if (this.homey.settings.get('log_enabled') === false) return;
    this.logEntries.unshift({ ts: Date.now(), kind, text });
    if (this.logEntries.length > this.logMax) this.logEntries.length = this.logMax;
    this.homey.settings.set('log_entries', this.logEntries);
  }

  getLog() {
    return { enabled: this.homey.settings.get('log_enabled') !== false, entries: this.logEntries };
  }

  clearLog() {
    this.logEntries = [];
    this.homey.settings.set('log_entries', this.logEntries);
    return this.getLog();
  }

  /** Test the panel connection for every paired device. Called from the app settings page. */
  async testConnection() {
    const devices = this.homey.drivers.getDriver('galaxy').getDevices();
    if (devices.length === 0) return { ok: false, results: [] };
    const results = [];
    for (const device of devices) {
      results.push({ name: device.getName(), ok: await device.isReachable() });
    }
    return { ok: results.every(r => r.ok), results };
  }

};
