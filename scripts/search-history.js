#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const os = require('os');

// Parse command line arguments
function parseArgs(args) {
  let query = '';
  let isRegex = false;
  let limit = 10;
  let afterDate = null;
  let beforeDate = null;
  let includeAssistant = false;
  let contextMessages = 0;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--regex') {
      isRegex = true;
    } else if (arg === '--limit' && args[i + 1]) {
      limit = parseInt(args[++i], 10);
    } else if (arg === '--after' && args[i + 1]) {
      afterDate = new Date(args[++i]);
    } else if (arg === '--before' && args[i + 1]) {
      beforeDate = new Date(args[++i]);
    } else if (arg === '--include-assistant') {
      includeAssistant = true;
    } else if (arg === '--context' && args[i + 1]) {
      contextMessages = parseInt(args[++i], 10);
    } else if (!arg.startsWith('--')) {
      query = arg;
    }
  }

  return { query, isRegex, limit, afterDate, beforeDate, includeAssistant, contextMessages };
}

function getProjectHistoryPath(cwd) {
  const projectSlug = cwd.replace(/[\/\.]/g, '-');
  return path.join(os.homedir(), '.claude', 'projects', projectSlug);
}

function extractExcerpt(text, query, contextChars = 50) {
  const cleanText = text.replace(/\s+/g, ' ').trim();
  const lowerText = cleanText.toLowerCase();
  const lowerQuery = query.toLowerCase();
  const idx = lowerText.indexOf(lowerQuery);

  if (idx === -1) {
    return cleanText.slice(0, contextChars * 2) + (cleanText.length > contextChars * 2 ? '...' : '');
  }

  const start = Math.max(0, idx - contextChars);
  const end = Math.min(cleanText.length, idx + query.length + contextChars);

  return (start > 0 ? '...' : '') +
    cleanText.slice(start, end) +
    (end < cleanText.length ? '...' : '');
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
    // Extract text from assistant messages (skip thinking blocks)
    if (Array.isArray(obj.message.content)) {
      return obj.message.content
        .filter(c => c.type === 'text')
        .map(c => c.text)
        .join(' ');
    }
  }
  return null;
}

function searchFile(filePath, query, isRegex, includeAssistant, contextMessages) {
  const content = fs.readFileSync(filePath, 'utf-8');
  const lines = content.split('\n').filter(Boolean);

  let summary = null;
  let date = null;
  const matches = [];
  let matchCount = 0;
  const allMessages = [];

  let pattern = null;
  if (isRegex) {
    try {
      pattern = new RegExp(query, 'gi');
    } catch (e) {
      console.error(`Invalid regex pattern: ${query}`);
      process.exit(1);
    }
  }

  // First pass: collect all messages and metadata
  let firstUserMessage = null;

  for (const line of lines) {
    try {
      const obj = JSON.parse(line);

      if (obj.timestamp && !date) {
        date = new Date(obj.timestamp);
      }

      // Store messages for context
      if (obj.type === 'user' || obj.type === 'assistant') {
        const text = getMessageText(obj);
        if (text) {
          // Capture first user message as title
          if (obj.type === 'user' && !firstUserMessage) {
            firstUserMessage = text;
          }
          allMessages.push({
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

  // Second pass: search and collect context
  for (let i = 0; i < allMessages.length; i++) {
    const msg = allMessages[i];

    // Skip assistant messages if not included
    if (msg.type === 'assistant' && !includeAssistant) continue;

    const isMatch = isRegex
      ? pattern && pattern.test(msg.text)
      : msg.text.toLowerCase().includes(query.toLowerCase());

    if (pattern) pattern.lastIndex = 0;

    if (isMatch) {
      matchCount++;
      if (matches.length < 3) {
        const excerpt = extractExcerpt(msg.text, query);
        const matchInfo = {
          excerpt,
          type: msg.type
        };

        // Add context messages if requested
        if (contextMessages > 0) {
          matchInfo.context = [];
          const startIdx = Math.max(0, i - contextMessages);
          const endIdx = Math.min(allMessages.length - 1, i + contextMessages);

          for (let j = startIdx; j <= endIdx; j++) {
            if (j !== i) {
              matchInfo.context.push({
                type: allMessages[j].type,
                excerpt: allMessages[j].text.slice(0, 100) + (allMessages[j].text.length > 100 ? '...' : '')
              });
            }
          }
        }

        matches.push(matchInfo);
      }
    }
  }

  return {
    sessionId: path.basename(filePath, '.jsonl'),
    summary,
    date,
    matches,
    matchCount
  };
}

function formatDate(date) {
  if (!date) return 'Unknown date';
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  });
}

function outputResults(results, query, contextMessages) {
  if (results.length === 0) {
    console.log(`No sessions found matching "${query}".`);
    return;
  }

  console.log(`Found ${results.length} matching session(s) for "${query}":\n`);

  results.forEach((r, i) => {
    const dateStr = formatDate(r.date);
    const title = r.summary || 'Untitled session';
    const shortId = r.sessionId.slice(0, 8);

    console.log(`${i + 1}. [${dateStr}] "${title}" (id: ${shortId}...)`);

    r.matches.forEach(m => {
      const prefix = m.type === 'assistant' ? '[A] ' : '';
      console.log(`   - ${prefix}"${m.excerpt}"`);

      // Show context if available
      if (m.context && m.context.length > 0) {
        m.context.forEach(c => {
          const ctxPrefix = c.type === 'assistant' ? '[A]' : '[U]';
          console.log(`      ${ctxPrefix} "${c.excerpt}"`);
        });
      }
    });

    console.log(`   Matches: ${r.matchCount}`);
    console.log(`   Full ID: ${r.sessionId}\n`);
  });
}

function main() {
  const args = process.argv.slice(2);

  if (args.length === 0 || args.includes('--help')) {
    console.log(`Usage: search-history.js [options] "<query>"

Options:
  --regex              Use regex pattern matching
  --limit N            Limit results (default: 10)
  --after YYYY-MM-DD   Only sessions after this date
  --before YYYY-MM-DD  Only sessions before this date
  --include-assistant  Search Claude's responses too
  --context N          Show N messages around each match
  --help               Show this help

Examples:
  search-history.js "authentication"
  search-history.js --regex "api.*token"
  search-history.js --limit 5 "database"
  search-history.js --after 2026-01-01 "mcp"
  search-history.js --include-assistant "error handling"
  search-history.js --context 2 "authentication"
`);
    return;
  }

  const { query, isRegex, limit, afterDate, beforeDate, includeAssistant, contextMessages } = parseArgs(args);

  if (!query) {
    console.error('Error: Please provide a search query.');
    process.exit(1);
  }

  const cwd = process.cwd();
  const historyDir = getProjectHistoryPath(cwd);

  if (!fs.existsSync(historyDir)) {
    console.log('No chat history found for this project.');
    return;
  }

  const files = fs.readdirSync(historyDir)
    .filter(f => f.endsWith('.jsonl') && !f.includes(path.sep));

  if (files.length === 0) {
    console.log('No chat history found for this project.');
    return;
  }

  const results = [];

  for (const file of files) {
    const filePath = path.join(historyDir, file);

    const stats = fs.statSync(filePath);
    if (stats.size === 0) continue;

    const result = searchFile(filePath, query, isRegex, includeAssistant, contextMessages);

    // Apply date filters
    if (result.date) {
      if (afterDate && result.date < afterDate) continue;
      if (beforeDate && result.date > beforeDate) continue;
    }

    if (result.matchCount > 0) {
      results.push(result);
    }
  }

  // Sort by date (newest first), then by match count
  results.sort((a, b) => {
    const dateA = a.date ? a.date.getTime() : 0;
    const dateB = b.date ? b.date.getTime() : 0;
    if (dateB !== dateA) return dateB - dateA;
    return b.matchCount - a.matchCount;
  });

  outputResults(results.slice(0, limit), query, contextMessages);
}

main();
