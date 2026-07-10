export default function handler(req, res) {
  // Only EmailJS's public key ships to the client — that key is designed by
  // EmailJS to be exposed client-side. Airtable and n8n stay server-only,
  // reached through the /api/airtable and /api/n8n proxy routes instead.
  const config = {
    emailjsServiceId:  process.env.EMAILJS_SERVICE_ID   || '',
    emailjsTemplateId: process.env.EMAILJS_TEMPLATE_ID  || '',
    emailjsPublicKey:  process.env.EMAILJS_PUBLIC_KEY   || ''
  };
  res.setHeader('Content-Type', 'application/javascript');
  res.end('window._JYORAH = ' + JSON.stringify(config) + ';');
}
