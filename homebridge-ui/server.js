/**
 * Backend for the plugin's settings page in the Homebridge UI: hands the page
 * the boxes and their settings as the plugin last found them in the account.
 * It reads the file the plugin writes at each start rather than signing in
 * itself, so the page never logs in to the tonies account.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { HomebridgePluginUiServer } from '@homebridge/plugin-ui-utils';

/** As in src/platform.ts. */
const BOXES_FILE = 'toniebox2-boxes.json';

class Toniebox2UiServer extends HomebridgePluginUiServer {
  constructor() {
    super();
    this.onRequest('/boxes', () => this.boxes());
    this.ready();
  }

  /** The boxes and their settings; none before the plugin first ran. */
  async boxes() {
    if (!this.homebridgeStoragePath) {
      return [];
    }
    try {
      const data = JSON.parse(await readFile(join(this.homebridgeStoragePath, BOXES_FILE), 'utf8'));
      return Array.isArray(data) ? data : [];
    } catch {
      return [];
    }
  }
}

void new Toniebox2UiServer();
