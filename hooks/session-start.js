#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const os = require('os');

async function readStdin() {
  return new Promise((resolve) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('readable', () => {
      let chunk;
      while ((chunk = process.stdin.read()) !== null) {
        data += chunk;
      }
    });
    process.stdin.on('end', () => {
      resolve(data);
    });
    // Timeout fallback if no stdin
    setTimeout(() => resolve(data), 100);
  });
}

function getProjectHistoryPath(cwd) {
  const projectSlug = cwd.replace(/[\/\.]/g, '-');
  return path.join(os.homedir(), '.claude', 'projects', projectSlug);
}

function formatDate(date) {
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  });
}

async function main() {
  try {
    const stdinData = await readStdin();
    let cwd = process.cwd();

    if (stdinData) {
      try {
        const input = JSON.parse(stdinData);
        if (input.cwd) {
          cwd = input.cwd;
        }
      } catch (e) {
        // Ignore parse errors, use cwd
      }
    }

    const historyDir = getProjectHistoryPath(cwd);

    if (!fs.existsSync(historyDir)) {
      // No history yet
      const output = {
        hookSpecificOutput: {
          hookEventName: 'SessionStart',
          additionalContext: '[History: No past sessions for this project]'
        }
      };
      console.log(JSON.stringify(output));
      return;
    }

    const files = fs.readdirSync(historyDir)
      .filter(f => f.endsWith('.jsonl') && !f.includes('/'))
      .map(f => {
        const filePath = path.join(historyDir, f);
        const stats = fs.statSync(filePath);
        return {
          name: f,
          mtime: stats.mtime,
          birthtime: stats.birthtime || stats.mtime
        };
      })
      .filter(f => {
        // Exclude empty files
        const filePath = path.join(historyDir, f.name);
        const stats = fs.statSync(filePath);
        return stats.size > 0;
      });

    if (files.length === 0) {
      const output = {
        hookSpecificOutput: {
          hookEventName: 'SessionStart',
          additionalContext: '[History: No past sessions for this project]'
        }
      };
      console.log(JSON.stringify(output));
      return;
    }

    // Sort by birthtime to get date range
    files.sort((a, b) => a.birthtime - b.birthtime);

    const oldestDate = files[0].birthtime;
    const newestDate = files[files.length - 1].mtime;

    let contextMsg;
    if (files.length === 1) {
      contextMsg = `[History: 1 past session from ${formatDate(oldestDate)}. Ask me to "search past chats" to find relevant context.]`;
    } else {
      contextMsg = `[History: ${files.length} past sessions, ${formatDate(oldestDate)} - ${formatDate(newestDate)}. Ask me to "search past chats for <topic>" to find relevant context.]`;
    }

    const output = {
      hookSpecificOutput: {
        hookEventName: 'SessionStart',
        additionalContext: contextMsg
      }
    };

    console.log(JSON.stringify(output));
  } catch (error) {
    // Silent failure - don't break session start
    console.log(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'SessionStart',
        additionalContext: ''
      }
    }));
  }
}

main();
