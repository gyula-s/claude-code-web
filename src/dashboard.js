const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

class Dashboard {
  constructor() {
    this.claudeProjectsDir = path.join(os.homedir(), '.claude', 'projects');
  }

  async getSessionData(sessions, claudeBridge) {
    const results = [];

    for (const [id, session] of sessions.entries()) {
      const workingDir = session.workingDir;
      const folder = workingDir ? path.basename(workingDir) : 'unknown';
      const active = session.active || false;

      const [gitInfo, status] = await Promise.all([
        workingDir ? this._getGitInfo(workingDir) : { branch: null, gitChanges: 0, unpushedCommits: 0 },
        this._getSessionStatus(session, active, workingDir)
      ]);

      // Get the last chunk of output buffer and strip ANSI codes
      const rawTail = (session.outputBuffer || []).slice(-30).join('');
      const tail = this._stripAnsi(rawTail)
        .split('\n')
        .filter(l => l.trim())
        .slice(-15)
        .join('\n');

      results.push({
        id,
        name: session.name,
        workingDir,
        folder,
        branch: gitInfo.branch,
        gitChanges: gitInfo.gitChanges,
        unpushedCommits: gitInfo.unpushedCommits,
        status,
        active,
        created: session.created,
        lastActivity: session.lastActivity,
        tail
      });
    }

    return { sessions: results };
  }

  async _getGitInfo(workingDir) {
    const [branch, changes, unpushed] = await Promise.all([
      this._runGit(workingDir, ['branch', '--show-current']),
      this._runGit(workingDir, ['status', '--porcelain']),
      this._runGit(workingDir, ['log', '@{u}..', '--oneline'])
    ]);

    return {
      branch: branch.trim() || null,
      gitChanges: changes ? changes.trim().split('\n').filter(l => l).length : 0,
      unpushedCommits: unpushed ? unpushed.trim().split('\n').filter(l => l).length : 0
    };
  }

  _runGit(cwd, args) {
    return new Promise((resolve) => {
      const child = execFile('git', ['-C', cwd, ...args], { timeout: 3000 }, (err, stdout) => {
        if (err) {
          resolve('');
          return;
        }
        resolve(stdout);
      });
    });
  }

  async _getSessionStatus(session, active, workingDir) {
    if (!active) return 'idle';

    if (!workingDir) return 'working';

    const transcriptFile = this._findTranscript(workingDir);
    if (!transcriptFile) return 'working';

    try {
      const stat = fs.statSync(transcriptFile);
      const ageMs = Date.now() - stat.mtimeMs;
      const lines = this._readLastLines(transcriptFile, 50);

      if (lines.length === 0) return 'working';

      const parsed = this._parseTranscriptLines(lines);
      const lastAssistant = parsed.filter(e => e.type === 'assistant').pop();
      const lastAssistantIdx = lastAssistant ? parsed.lastIndexOf(lastAssistant) : -1;

      if (lastAssistant && lastAssistant.message) {
        const stopReason = lastAssistant.message.stop_reason;

        // permission: assistant wants to use a tool and nothing has followed
        // (no newer assistant message means we're waiting for approval)
        if (stopReason === 'tool_use') {
          const hasNewerAssistant = parsed.slice(lastAssistantIdx + 1).some(e => e.type === 'assistant');
          if (!hasNewerAssistant) return 'permission';
        }

        // waiting: assistant finished (end_turn) and it's the last substantive entry
        // (only user meta/command messages or file-history-snapshots may follow)
        if (stopReason === 'end_turn') {
          const hasNewerAssistant = parsed.slice(lastAssistantIdx + 1).some(e => e.type === 'assistant');
          if (!hasNewerAssistant) return 'waiting';
        }
      }

      // working: transcript updated recently
      if (ageMs < 30000) return 'working';

      // stuck: process running but transcript stale
      return 'stuck';
    } catch (err) {
      return 'working';
    }
  }

  _findTranscript(workingDir) {
    try {
      if (!fs.existsSync(this.claudeProjectsDir)) return null;

      const dirs = fs.readdirSync(this.claudeProjectsDir);
      // The project path in ~/.claude/projects/ uses - as separator
      // e.g. /Users/foo/work/project -> -Users-foo-work-project
      const encodedDir = workingDir.replace(/\//g, '-');

      for (const dir of dirs) {
        if (dir === encodedDir) {
          const projectDir = path.join(this.claudeProjectsDir, dir);
          const stat = fs.statSync(projectDir);
          if (!stat.isDirectory()) continue;

          // Find the most recent .jsonl file
          const files = fs.readdirSync(projectDir)
            .filter(f => f.endsWith('.jsonl'))
            .map(f => ({
              name: f,
              path: path.join(projectDir, f),
              mtime: fs.statSync(path.join(projectDir, f)).mtimeMs
            }))
            .sort((a, b) => b.mtime - a.mtime);

          if (files.length > 0) return files[0].path;
        }
      }
      return null;
    } catch (err) {
      return null;
    }
  }

  _readLastLines(filePath, count) {
    try {
      const content = fs.readFileSync(filePath, 'utf8');
      const lines = content.trim().split('\n');
      return lines.slice(-count);
    } catch (err) {
      return [];
    }
  }

  _stripAnsi(str) {
    // Strip ANSI escape sequences, cursor movement, OSC sequences
    return str
      .replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '')
      .replace(/\x1b\][^\x07]*\x07/g, '')
      .replace(/\x1b\[[\?]?[0-9;]*[hlJKmsu]/g, '')
      .replace(/\x1b[()][AB012]/g, '')
      .replace(/\x1b\[\d*[ABCDEFGHIJKST]/g, '')
      .replace(/\r/g, '');
  }

  _parseTranscriptLines(lines) {
    const entries = [];
    for (const line of lines) {
      try {
        const obj = JSON.parse(line);
        if (obj.type) entries.push(obj);
      } catch (e) {
        // skip malformed lines
      }
    }
    return entries;
  }
}

module.exports = Dashboard;
