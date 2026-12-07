# WhisperAero Roadmap

WhisperAero rolls out new capabilities phase by phase behind toggleable flags in **Settings -> Feature flags**.
Every feature ships with a clear default state so you can opt in, customize behavior, or turn features off at any time.

## Phase 1: Messaging Comfort & Privacy Controls (`Live in v49`)

| Flag ID | Feature | Default | Scope | Status |
| --- | --- | --- | --- | --- |
| `enterToSend` | Enter sends message (`Shift+Enter` for newline; `Ctrl/Cmd+Enter` when off) | `On` | Client | Live (v49) |
| `markdownFormatting` | Inline text formatting (`**bold**`, `*italic*`, `~~strike~~`, `` `code` ``) | `On` | Client | Live (v49) |
| `privacyReadReceipts` | Send read receipts to contacts | `On` | Client | Live (v49) |
| `privacyTypingIndicators` | Send typing indicators to contacts | `On` | Client | Live (v49) |
| `compactDensity` | Compact chat list and thread spacing | `Off` | Client | Live (v49) |
| `linkPreviews` | Rich link preview cards in chat | `On` | Client / Edge Function | Live (v49) |

## Phase 2: Chat Organization & Power Tools (`Live in v50`)

| Flag ID | Feature | Default | Scope | Status |
| --- | --- | --- | --- | --- |
| `pinnedChats` | Pin up to 5 conversations above recent chats | `Off` | Client | Live (v50) |
| `archivedChats` | Archive quiet chats into a collapsible section | `Off` | Client | Live (v50) |
| `starredMessages` | Bookmark important messages and browse them in Settings / More | `Off` | Client | Live (v50) |
| `chatFolders` | Custom chat list folder tabs alongside All, Unread, and Favorites | `Off` | Client | Live (v50) |

## Phase 3: Expressive Media & Richer Threads (`Live in v50`)

| Flag ID | Feature | Default | Scope | Status |
| --- | --- | --- | --- | --- |
| `pinnedMessages` | Pin a message to the top bar of a conversation | `Off` | Client / Supabase | Live (v50) |
| `disappearingMessages` | Per-chat auto-expire timer (24h, 7d, 30d) | `Off` | Client / Supabase | Live (v50) |
| `voicePlaybackSpeed` | 1x / 1.5x / 2x voice playback speed and auto-play next voice note | `Off` | Client | Live (v50) |
| `scheduledMessages` | Queue a message to send automatically at a chosen time | `Off` | Client | Live (v50) |

## Phase 4: Groups, Live Calling & Security Polish (`Live in v50`)

| Flag ID | Feature | Default | Scope | Status |
| --- | --- | --- | --- | --- |
| `groupChats` | Encrypted multi-member group chats with per-device E2EE keys | `Off` | Client / Supabase | Live (v50) |
| `webrtcVoiceCalls` | Upgrade call alerts to live WebRTC audio/video calls | `Off` | Client / Realtime | Live (v50) |
| `chatExport` | Export decrypted conversations locally as JSON or Markdown | `Off` | Client | Live (v50) |
| `chatImport` | Import a Whisper JSON export as a local archive or inline view | `Off` | Client | Live (v50) |
| `appLockBiometric` | Require PIN or device biometrics when reopening Whisper | `Off` | Client / WebAuthn | Live (v50) |
