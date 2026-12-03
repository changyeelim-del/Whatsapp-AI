import 'dotenv/config';
import express from 'express';
import OpenAI from 'openai';
import { createHmac, timingSafeEqual } from 'node:crypto';

const app = express();
const port = Number(process.env.PORT || 3000);
const maxTextLength = Number(process.env.MAX_TEXT_LENGTH || 1000);
const apiVersion = process.env.WHATSAPP_API_VERSION || 'v23.0';
const graphBase = `https://graph.facebook.com/${apiVersion}`;

const requiredEnv = [
  'WHATSAPP_VERIFY_TOKEN',
  'WHATSAPP_ACCESS_TOKEN',
  'WHATSAPP_PHONE_NUMBER_ID',
  'OPENAI_API_KEY',
];
const missingEnv = requiredEnv.filter((key) => !process.env[key]);
if (missingEnv.length) {
  console.error(`Missing required environment variables: ${missingEnv.join(', ')}`);
  process.exit(1);
}
if (!Number.isInteger(maxTextLength) || maxTextLength < 1 || maxTextLength > 4096) {
  console.error('MAX_TEXT_LENGTH must be an integer between 1 and 4096.');
  process.exit(1);
}

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

// Keep the raw request body so Meta webhook signatures can be verified.
app.use('/webhook', express.raw({ type: 'application/json', limit: '1mb' }));
app.use(express.json({ limit: '1mb' }));

app.get('/health', (_req, res) => res.status(200).json({ status: 'ok' }));

app.get('/webhook', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (mode === 'subscribe' && token === process.env.WHATSAPP_VERIFY_TOKEN) {
    return res.status(200).send(challenge);
  }
  return res.sendStatus(403);
});

function hasValidMetaSignature(rawBody, signatureHeader) {
  const secret = process.env.META_APP_SECRET;
  if (!secret) return process.env.NODE_ENV !== 'production';
  if (!signatureHeader?.startsWith('sha256=')) return false;

  const received = Buffer.from(signatureHeader.slice('sha256='.length), 'hex');
  const expected = createHmac('sha256', secret).update(rawBody).digest();
  return received.length === expected.length && timingSafeEqual(received, expected);
}

async function sendWhatsAppText(to, body) {
  const response = await fetch(`${graphBase}/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.WHATSAPP_ACCESS_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'text',
      text: { body },
    }),
  });
  if (!response.ok) {
    throw new Error(`WhatsApp text send failed (${response.status}): ${await response.text()}`);
  }
}

async function sendWhatsAppAudio(to, audioBuffer) {
  const form = new FormData();
  form.append('messaging_product', 'whatsapp');
  form.append('type', 'audio/mpeg');
  form.append('file', new Blob([audioBuffer], { type: 'audio/mpeg' }), 'speech.mp3');

  const uploadResponse = await fetch(
    `${graphBase}/${process.env.WHATSAPP_PHONE_NUMBER_ID}/media`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.WHATSAPP_ACCESS_TOKEN}` },
      body: form,
    },
  );
  if (!uploadResponse.ok) {
    throw new Error(`WhatsApp media upload failed (${uploadResponse.status}): ${await uploadResponse.text()}`);
  }
  const { id: mediaId } = await uploadResponse.json();
  if (!mediaId) throw new Error('WhatsApp media upload returned no media ID.');

  const sendResponse = await fetch(`${graphBase}/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.WHATSAPP_ACCESS_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'audio',
      audio: { id: mediaId },
    }),
  });
  if (!sendResponse.ok) {
    throw new Error(`WhatsApp audio send failed (${sendResponse.status}): ${await sendResponse.text()}`);
  }
}

async function processMessage(message) {
  if (message.type !== 'text' || !message.from || !message.text?.body) return;

  const text = message.text.body.trim();
  if (!text) return;
  if (text.length > maxTextLength) {
    await sendWhatsAppText(
      message.from,
      `That message is too long. Please send no more than ${maxTextLength} characters.`,
    );
    return;
  }

  try {
    const speech = await openai.audio.speech.create({
      model: process.env.OPENAI_TTS_MODEL || 'tts-1',
      voice: process.env.OPENAI_TTS_VOICE || 'alloy',
      input: text,
      response_format: 'mp3',
    });
    const audioBuffer = Buffer.from(await speech.arrayBuffer());
    await sendWhatsAppAudio(message.from, audioBuffer);
  } catch (error) {
    console.error('Message processing failed:', error);
    await sendWhatsAppText(message.from, 'Sorry, I could not create the audio right now. Please try again later.')
      .catch((sendError) => console.error('Could not send failure notice:', sendError));
  }
}

app.post('/webhook', (req, res) => {
  const rawBody = req.body;
  if (!Buffer.isBuffer(rawBody) || !hasValidMetaSignature(rawBody, req.get('x-hub-signature-256'))) {
    return res.sendStatus(401);
  }

  let payload;
  try {
    payload = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return res.sendStatus(400);
  }
  if (payload.object !== 'whatsapp_business_account') return res.sendStatus(404);

  // Acknowledge promptly; webhook delivery should not wait on external APIs.
  res.sendStatus(200);
  for (const entry of payload.entry || []) {
    for (const change of entry.changes || []) {
      for (const message of change.value?.messages || []) {
        void processMessage(message);
      }
    }
  }
});

app.listen(port, () => console.log(`WhatsApp TTS webhook listening on port ${port}`));
