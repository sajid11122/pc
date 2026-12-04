# Telegram setup (short)

1. Telegram e **@BotFather** open koro -> `/newbot` -> naam/username dao -> **Bot Token** pabe.
2. Notun **Private Channel** banao.
3. Channel > Administrators > Add Admin > tomar bot ke select koro, **Post Messages** permission on rakho.
4. Channel e ekta message pathao, tarpor browser e kholo:
   `https://api.telegram.org/bot<TOKEN>/getUpdates`
   Result e `"chat":{"id":-100xxxxxxxxxx,...}` -- eta-i **Channel ID**.
5. Dashboard > Telegram Settings e Token + Channel ID boshao > **Save & Test connection**.

Limits: cloud Bot API te upload limit **50 MB**. Server automatic compress kore; na hole "failed" dekhabe (kokhono mittha success dekhay na).
Boro file lagle self-hosted Telegram Bot API server chalao (limit 2000 MB) ebong `TELEGRAM_API_BASE` / `TELEGRAM_MAX_UPLOAD_MB=1900` set koro.
