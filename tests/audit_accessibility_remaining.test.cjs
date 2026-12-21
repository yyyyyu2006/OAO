'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const index = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
const gomokuCss = fs.readFileSync(path.join(__dirname, '../css/modules/gomoku.css'), 'utf8');
const chatSettings = fs.readFileSync(path.join(__dirname, '../js/modules/chat_settings_html.js'), 'utf8');

test('F-167 Gomoku difficulty select has a visible keyboard focus style', () => {
    assert.match(index, /<select data-gm-difficulty>/);
    assert.match(gomokuCss, /\.gm-field:has\(select:focus-visible\)\s*\{/);
});

test('F-210 real-reply and quiet-period switches have screen-reader names', () => {
    assert.match(chatSettings, /id="setting-real-reply-enabled"[^>]*aria-labelledby="real-reply-card-title"/);
    assert.match(chatSettings, /id="setting-real-reply-quiet-enabled"[^>]*aria-labelledby="real-reply-quiet-label"/);
});

test('F-264 API settings added controls expose their visible labels', () => {
    for (const [id, label] of [
        ['system-notification-switch', 'system-notification-label'],
        ['visual-memory-enabled', 'visual-memory-label'],
        ['visual-memory-context-enabled', 'visual-memory-context-label']
    ]) assert.match(index, new RegExp(`id="${id}"[^>]*aria-labelledby="${label}"`));
    assert.match(index, /id="minimax-tts-speed"[^>]*aria-label="语速"/);
    assert.match(index, /id="minimax-tts-pitch"[^>]*aria-label="音调"/);
});
