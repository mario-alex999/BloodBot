export default async function handler(request, response) {
  if (request.method !== 'POST') return response.status(405).json({ error: 'Method not allowed' });
  const authToken = process.env.CHARACTER_GENERATION_TOKEN;
  if (authToken && request.headers.authorization !== `Bearer ${authToken}`) return response.status(401).json({ error: 'Unauthorized' });
  if (!process.env.OPENAI_API_KEY) return response.status(503).json({ error: 'Character generation is not configured on this deployment' });
  const { name, prompt, references = [] } = request.body || {};
  if (typeof name !== 'string' || typeof prompt !== 'string' || !name.trim() || !prompt.trim() || name.length > 80 || prompt.length > 1200) return response.status(400).json({ error: 'A valid name and prompt are required' });
  const form = new FormData();
  form.append('model', process.env.IMAGE_MODEL || 'gpt-image-1');
  form.append('size', '1024x1024');
  form.append('quality', 'medium');
  form.append('n', '1');
  form.append('prompt', `Create one original BloodBot arena gladiator. Name: ${name.trim()}. User concept: ${prompt.trim()}. Use the supplied roster portraits only as visual references for the established universe: scorched bronze, ash, iron, blood-red cloth, mythic arena silhouettes and cinematic realism. Preserve the shared universe, but do not copy any reference character, face, costume, logo, text or exact weapon. Full body, centered, no text, no watermark, no extra characters.`);
  for (const [index, reference] of references.slice(0, 6).entries()) {
    const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(reference);
    if (match) form.append('image[]', new Blob([Buffer.from(match[2], 'base64')], { type: match[1] }), `roster-reference-${index}.png`);
  }
  const upstream = await fetch('https://api.openai.com/v1/images/edits', { method: 'POST', headers: { authorization: `Bearer ${process.env.OPENAI_API_KEY}` }, body: form });
  if (!upstream.ok) return response.status(502).json({ error: `Image generation failed (${upstream.status})` });
  const result = await upstream.json();
  const image = result.data?.[0]?.b64_json ? `data:image/png;base64,${result.data[0].b64_json}` : result.data?.[0]?.url;
  if (!image) return response.status(502).json({ error: 'Image provider returned no image' });
  return response.status(200).json({ image, name: name.trim() });
}
