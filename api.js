'use strict';

module.exports = {
  // GET /test — "Test connection" button on the app settings page.
  async testConnection({ homey }) {
    return homey.app.testConnection();
  },

  // GET /log — return the in-app event log.
  async getLog({ homey }) {
    return homey.app.getLog();
  },

  // POST /log/clear — empty the in-app event log.
  async clearLog({ homey }) {
    return homey.app.clearLog();
  },
};
