/**
 * Backend for the plugin's settings page in the Homebridge UI: hands the page
 * the boxes and their settings as the plugin last found them in the account,
 * and what was listened to. It reads the files the plugin writes rather than signing in
 * itself, so the page never logs in to the tonies account.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { HomebridgePluginUiServer } from '@homebridge/plugin-ui-utils';

import { LISTENING_FILE, listeningTable, parseLedger } from '../dist/listening.js';

/** As in src/platform.ts. */
const BOXES_FILE = 'toniebox2-boxes.json';

class Toniebox2UiServer extends HomebridgePluginUiServer {
  constructor() {
    super();
    this.onRequest('/boxes', () => this.boxes());
    this.onRequest('/listening', () => this.listening());
    this.ready();
  }

  /** What was listened to; nothing before the first tonie played. */
  async listening() {
    let ledger = {};
    try {
      ledger = parseLedger(JSON.parse(await readFile(join(this.homebridgeStoragePath, LISTENING_FILE), 'utf8')));
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        throw error;
      }
    }
    return listeningTable(ledger, new Date());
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
