import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serverEntry = path.resolve(__dirname, '..', '..', 'dist', 'index.js');

/**
 * Minimal MCP stdio client for tests. Spawns the built server, speaks
 * newline-delimited JSON-RPC over stdin/stdout, and keeps every raw stdout
 * line around so tests can assert stdout never carries anything but JSON-RPC.
 */
export class McpTestClient {
  constructor(env = {}) {
    this.child = spawn(process.execPath, [serverEntry], {
      env: { ...process.env, ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.nextId = 1;
    this.pending = new Map();
    this.stdoutLines = [];
    this.stderrChunks = [];
    this._buffer = '';

    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', (chunk) => this._onStdout(chunk));
    this.child.stderr.setEncoding('utf8');
    this.child.stderr.on('data', (chunk) => this.stderrChunks.push(chunk));
  }

  _onStdout(chunk) {
    this._buffer += chunk;
    const lines = this._buffer.split('\n');
    this._buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (line.trim() === '') continue;
      this.stdoutLines.push(line);
      let msg;
      try {
        msg = JSON.parse(line);
      } catch (err) {
        // Left as an invalid line on purpose — tests assert on stdoutLines directly
        // rather than throwing here, so a stray non-JSON line surfaces as a failed
        // assertion instead of an unhandled exception deep in a data event.
        continue;
      }
      if (msg && Object.prototype.hasOwnProperty.call(msg, 'id') && this.pending.has(msg.id)) {
        this.pending.get(msg.id)(msg);
        this.pending.delete(msg.id);
      }
    }
  }

  _send(msg) {
    this.child.stdin.write(JSON.stringify(msg) + '\n');
  }

  notify(method, params) {
    this._send({ jsonrpc: '2.0', method, params });
  }

  request(method, params, { timeoutMs = 15000 } = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Timed out waiting for response to ${method} (id ${id})`));
      }, timeoutMs);
      this.pending.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      this._send({ jsonrpc: '2.0', id, method, params });
    });
  }

  async initialize() {
    const res = await this.request('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'mcp-test-client', version: '0.0.1' },
    });
    this.notify('notifications/initialized');
    return res;
  }

  async listTools() {
    return this.request('tools/list', {});
  }

  async callTool(name, args, opts) {
    return this.request('tools/call', { name, arguments: args ?? {} }, opts);
  }

  stderr() {
    return this.stderrChunks.join('');
  }

  async close() {
    this.child.stdin.end();
    await new Promise((resolve) => {
      this.child.once('exit', resolve);
      setTimeout(() => {
        this.child.kill();
        resolve();
      }, 2000);
    });
  }
}
