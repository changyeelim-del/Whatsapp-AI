# WhatsApp Text-to-Speech Bot

A Node.js webhook that turns incoming WhatsApp text messages into spoken audio using OpenAI text-to-speech, then replies with the audio on WhatsApp.

## Requirements

- Node.js 20+
- A Meta WhatsApp Cloud API app with a phone number, access token, and webhook configured
- An OpenAI API key with access to text-to-speech
- A public HTTPS URL for the webhook in production

## Setup

1. Copy `.env.example` to `.env` and set the values. Never commit `.env` or share tokens publicly.
2. Install dependencies with `npm install`.
3. Start the server with `npm start`.
4. Configure the Meta webhook URL as `https://YOUR_HOST/webhook` and subscribe to the `messages` webhook field. Use the same `WHATSAPP_VERIFY_TOKEN` in Meta and `.env`.
5. Set the webhook callback URL to the public HTTPS address. The server verifies WhatsApp webhook signatures when `META_APP_SECRET` is configured.

For local development, expose port 3000 through a trusted HTTPS tunnel and use its URL in the Meta app. Do not expose secrets in tunnel logs or screenshots.

## Usage

Send a text message to the configured WhatsApp number. The bot replies with an audio file containing the spoken text. The initial implementation is English-only, limits input to 1,000 characters, and uses OpenAI's `tts-1` model with the `alloy` voice. It accepts a `voice` option from the documented supported voice names through `OPENAI_TTS_VOICE`.

## Configuration

See `.env.example` for environment variables. `WHATSAPP_API_VERSION` defaults to `v23.0`; set it to a currently supported Graph API version for your Meta app.

## Notes

- WhatsApp Cloud API and OpenAI usage may incur charges.
- The bot only processes text messages and ignores its own messages to avoid reply loops.
- Keep access tokens and app secrets private; rotate them immediately if exposed.
