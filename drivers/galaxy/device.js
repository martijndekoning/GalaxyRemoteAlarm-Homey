'use strict';

const Homey = require('homey');
const { runCommand } = require('../../lib/MTechClient');

const STATE_TO_ACTION = {
  armed: 'arm_away',
  partially_armed: 'arm_home',
  disarmed: 'disarm',
};

module.exports = class GalaxyDevice extends Homey.Device {

  async onInit() {
    this.busy = Promise.resolve();
    this.registerCapabilityListener('homealarm_state', value => this.sendAction(STATE_TO_ACTION[value]));
    if (this.getCapabilityValue('alarm_generic') === null) await this.setCapabilityValue('alarm_generic', false);
  }

  /** Validate the connection whenever connection settings change; reject the change if it fails. */
  async onSettings({ newSettings, changedKeys }) {
    const connectionKeys = ['host', 'port', 'pin', 'user_index'];
    if (!changedKeys.some(key => connectionKeys.includes(key))) return;
    try {
      await runCommand({
        host: newSettings.host,
        port: newSettings.port,
        pin: newSettings.pin,
        userIndex: newSettings.user_index,
        log: (...a) => this.log(...a),
      }, null, { attempts: 2, delay: 1000 });
    } catch (err) {
      throw new Error(this.homey.__('errors.settings_test_failed', { message: err.message }));
    }
  }

  /** True when the panel answers a login right now. Backs the "panel reachable" flow condition. */
  async isReachable() {
    const s = this.getSettings();
    try {
      await runCommand({
        host: s.host,
        port: s.port,
        pin: s.pin,
        userIndex: s.user_index,
        log: (...a) => this.log(...a),
      }, null, { attempts: 2, delay: 1000 });
      return true;
    } catch (err) {
      this.log('reachability test failed:', err.message);
      return false;
    }
  }

  /** Send arm/disarm to the panel. Commands are serialised: the panel accepts one connection at a time. */
  sendAction(action) {
    const run = this.busy.then(async () => {
      const s = this.getSettings();
      this.log(`Sending ${action}`);
      await runCommand({
        host: s.host,
        port: s.port,
        pin: s.pin,
        userIndex: s.user_index,
        log: (...a) => this.log(...a),
      }, action);
      await this.setAvailable();
      this.homey.app.pushLog('command', `${this.getName()}: ${action}`);
      if (action === 'arm_night') await this.setCapabilityValue('homealarm_state', 'partially_armed');
    });
    this.busy = run.catch(() => {});
    return run.catch(async err => {
      this.error(`${action} failed:`, err.message);
      this.homey.app.pushLog('error', `${this.getName()}: ${action} — ${err.message}`);
      throw new Error(this.homey.__('errors.command_failed', { message: err.message }));
    });
  }

  async onSiaEvent(ev) {
    if (ev.setState) await this.setCapabilityValue('homealarm_state', ev.setState);
    if (ev.alarm !== null) await this.setCapabilityValue('alarm_generic', ev.alarm);
    await this.setCapabilityValue('galaxy_last_event', `${ev.time} ${ev.text || ev.description}`.trim());

    await this.maybeLogTimeline(ev);

    const tokens = {
      code: ev.code,
      description: ev.description,
      text: ev.text || '',
      zone: ev.zone || '',
      user: ev.user || '',
    };
    await this.homey.app.eventTrigger.trigger(this, tokens, {});

    if (ev.zoneOpen !== null && ev.zone) {
      await this.homey.app.zoneTrigger.trigger(this, { zone: ev.zone, open: ev.zoneOpen, text: ev.text || '' }, {});
    }
  }

  /** Post a readable line to the Homey timeline. Default: only arm/disarm and alarms. */
  async maybeLogTimeline(ev) {
    const s = this.getSettings();
    if (s.timeline_enabled === false) return;
    const important = Boolean(ev.setState) || ev.alarm === true;
    if (!important && s.timeline_all !== true) return;

    const base = (ev.text && ev.text.trim()) || ev.description;
    const extra = [];
    if (ev.zone) extra.push(`zone ${ev.zone}`);
    if (ev.user) extra.push(`gebr. ${ev.user}`);
    const excerpt = `${this.getName()}: ${base}${extra.length ? ` (${extra.join(', ')})` : ''}`;

    try {
      await this.homey.notifications.createNotification({ excerpt });
    } catch (err) {
      this.error('timeline notification failed:', err.message);
    }
  }

};
