'use strict';

const Homey = require('homey');
const { runCommand } = require('../../lib/MTechClient');

module.exports = class GalaxyDriver extends Homey.Driver {

  async onInit() {
    this.homey.flow.getActionCard('arm_night')
      .registerRunListener(({ device }) => device.sendAction('arm_night'));
    this.homey.flow.getConditionCard('panel_reachable')
      .registerRunListener(({ device }) => device.isReachable());
  }

  async onPair(session) {
    session.setHandler('test', async data => {
      await runCommand({
        host: data.host,
        port: data.port,
        pin: data.pin,
        userIndex: data.userIndex,
        log: (...a) => this.log(...a),
      }, null);
      return true;
    });
  }

};
