export default async function handler(request, response) {
  if (request.method !== 'POST') return response.status(405).json({ error: 'Method not allowed' });
  const body = request.body || {};
  if (typeof body.name !== 'string' || typeof body.description !== 'string' || !body.name.trim() || !body.description.trim() || !Array.isArray(body.attributes)) return response.status(400).json({ error: 'Invalid metadata payload' });
  if (!process.env.PINATA_JWT) return response.status(503).json({ error: 'Metadata pinning is not configured on this deployment' });
  const metadata = { name: body.name.trim(), description: body.description.trim(), image: body.image, attributes: body.attributes.slice(0, 32) };
  const upstream = await fetch('https://api.pinata.cloud/pinning/pinJSONToIPFS', { method: 'POST', headers: { authorization: `Bearer ${process.env.PINATA_JWT}`, 'content-type': 'application/json' }, body: JSON.stringify({ pinataContent: metadata, pinataMetadata: { name: metadata.name } }) });
  if (!upstream.ok) return response.status(502).json({ error: 'IPFS metadata pinning failed' });
  const result = await upstream.json();
  if (!result.IpfsHash) return response.status(502).json({ error: 'IPFS provider returned no CID' });
  return response.status(200).json({ uri: `ipfs://${result.IpfsHash}`, cid: result.IpfsHash });
}
