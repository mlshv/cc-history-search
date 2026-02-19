#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const os = require('os');

function parseArgs(args) {
  let sessionId = '';
  let around = '';
  let contextMessages = 10;
  let offset = 0;
  let limit = 20;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--around' && args[i + 1]) {
      around = args[++i];
    } else if (arg === '--context' && args[i + 1]) {
      contextMessages = parseInt(args[++i], 10);
    } else if (arg === '--offset' && args[i + 1]) {
      offset = parseInt(args[++i], 10);
    } else if (arg === '--limit' && args[i + 1]) {
      limit = parseInt(args[++i], 10);
    } else if (!arg.startsWith('--')) {
      sessionId = arg;
    }
  }

  return { sessionId, around, contextMessages, offset, limit };
}

function getProjectHistoryPath(cwd) {
  const projectSlug = cwd.replace(/[\/\.]/g, '-');
  return path.join(os.homedir(), '.claude', 'projects', projectSlug);
}

function findSessionFile(historyDir, sessionId) {
  const files = fs.readdirSync(historyDir)
    .filter(f => f.endsWith('.jsonl'));

  // Try exact match first
  const exactMatch = files.find(f => f === `${sessionId}.jsonl`);
  if (exactMatch) return path.join(historyDir, exactMatch);

  // Try partial match (prefix)
  const partialMatch = files.find(f => f.startsWith(sessionId));
  if (partialMatch) return path.join(historyDir, partialMatch);

  return null;
}

function getMessageText(obj) {
  if (obj.type === 'user' && obj.message?.content) {
    if (typeof obj.message.content === 'string') {
      if (obj.message.content.includes('tool_result') ||
          obj.message.content.includes('<local-command-')) {
        return null;
      }
      return obj.message.content;
    } else if (Array.isArray(obj.message.content)) {
      if (obj.message.content.some(c => c.type === 'tool_result')) {
        return null;
      }
      return obj.message.content
        .filter(c => c.type === 'text')
        .map(c => c.text)
        .join(' ');
    }
  } else if (obj.type === 'assistant' && obj.message?.content) {
    if (Array.isArray(obj.message.content)) {
      return obj.message.content
        .filter(c => c.type === 'text')
        .map(c => c.text)
        .join(' ');
    }
  }
  return null;
}

function loadSession(filePath) {
  const content = fs.readFileSync(filePath, 'utf-8');
  const lines = content.split('\n').filter(Boolean);

  let summary = null;
  let date = null;
  let firstUserMessage = null;
  const messages = [];

  for (const line of lines) {
    try {
      const obj = JSON.parse(line);

      if (obj.timestamp && !date) {
        date = new Date(obj.timestamp);
      }

      if (obj.type === 'user' || obj.type === 'assistant') {
        const text = getMessageText(obj);
        if (text) {
          // Capture first user message as title
          if (obj.type === 'user' && !firstUserMessage) {
            firstUserMessage = text;
          }
          messages.push({
            type: obj.type,
            text,
            timestamp: obj.timestamp
          });
        }
      }
    } catch (e) {
      // Skip malformed lines
    }
  }

  // Use first user message as title (truncated to tweet size)
  if (firstUserMessage) {
    const cleaned = firstUserMessage.replace(/\s+/g, ' ').trim();
    summary = cleaned.length > 280 ? cleaned.slice(0, 277) + '...' : cleaned;
  }

  return { summary, date, messages, sessionId: path.basename(filePath, '.jsonl') };
}

function formatDate(date) {
  if (!date) return 'Unknown date';
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  });
}

function truncateText(text, maxLength = 500) {
  if (text.length <= maxLength) return text;
  return text.slice(0, maxLength) + '...';
}

function outputSession(session, messages, offset, total) {
  console.log(`Session: ${session.sessionId}`);
  console.log(`Date: ${formatDate(session.date)}`);
  console.log(`Title: "${session.summary || 'Untitled session'}"`);
  console.log(`Messages ${offset + 1}-${offset + messages.length} of ${total}:\n`);

  messages.forEach((msg, i) => {
    const prefix = msg.type === 'user' ? '[USER]' : '[ASSISTANT]';
    const text = truncateText(msg.text);
    console.log(`${prefix} ${text}\n`);
  });

  if (offset + messages.length < total) {
    console.log(`\n... ${total - offset - messages.length} more messages. Use --offset ${offset + messages.length} to continue.`);
  }
}

function main() {
  const args = process.argv.slice(2);

  if (args.length === 0 || args.includes('--help')) {
    console.log(`Usage: get-session.js <session-id> [options]

Arguments:
  session-id           Full or partial session UUID

Options:
  --around "text"      Center output around message containing text
  --context N          Messages before/after when using --around (default: 10)
  --offset N           Start from message N (for pagination)
  --limit N            Max messages to return (default: 20)
  --help               Show this help

Examples:
  get-session.js abc123-def456
  get-session.js abc123 --around "authentication" --context 5
  get-session.js abc123 --offset 20 --limit 20
`);
    return;
  }

  const { sessionId, around, contextMessages, offset, limit } = parseArgs(args);

  if (!sessionId) {
    console.error('Error: Please provide a session ID.');
    process.exit(1);
  }

  const cwd = process.cwd();
  const historyDir = getProjectHistoryPath(cwd);

  if (!fs.existsSync(historyDir)) {
    console.log('No chat history found for this project.');
    return;
  }

  const sessionFile = findSessionFile(historyDir, sessionId);

  if (!sessionFile) {
    console.error(`Error: Session "${sessionId}" not found.`);
    console.log('\nAvailable sessions:');

    const files = fs.readdirSync(historyDir)
      .filter(f => f.endsWith('.jsonl'))
      .slice(0, 10);

    files.forEach(f => {
      console.log(`  ${f.replace('.jsonl', '')}`);
    });

    if (files.length === 10) {
      console.log('  ...');
    }

    process.exit(1);
  }

  const session = loadSession(sessionFile);

  if (session.messages.length === 0) {
    console.log('Session has no messages.');
    return;
  }

  let startIdx = offset;
  let endIdx = offset + limit;

  // If --around is specified, find the message and center around it
  if (around) {
    const lowerAround = around.toLowerCase();
    const matchIdx = session.messages.findIndex(m =>
      m.text.toLowerCase().includes(lowerAround)
    );

    if (matchIdx === -1) {
      console.log(`No message found containing "${around}".`);
      console.log(`\nShowing first ${limit} messages instead:\n`);
    } else {
      startIdx = Math.max(0, matchIdx - contextMessages);
      endIdx = Math.min(session.messages.length, matchIdx + contextMessages + 1);
      console.log(`Found match at message ${matchIdx + 1}. Showing context:\n`);
    }
  }

  // Ensure bounds
  startIdx = Math.max(0, startIdx);
  endIdx = Math.min(session.messages.length, endIdx);

  const messagesToShow = session.messages.slice(startIdx, endIdx);

  outputSession(session, messagesToShow, startIdx, session.messages.length);
}

main();
