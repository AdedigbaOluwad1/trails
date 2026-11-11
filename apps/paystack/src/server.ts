import { createServer } from 'node:http';
import { createPaystack } from './app';

const port = Number(process.env.PORT ?? 8790);
const secretKey = process.env.PAYSTACK_SECRET_KEY ?? 'sk_test_paystack_sim_key';
const paystack = createPaystack({ secretKey });

createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const body = Buffer.concat(chunks);
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) value.forEach((v) => headers.append(name, v));
    else if (value !== undefined) headers.set(name, value);
  }
  const response = await paystack.fetch(
    new Request(`http://${req.headers.host ?? 'localhost'}${req.url ?? '/'}`, {
      method: req.method,
      headers,
      ...(body.length > 0 && req.method !== 'GET' && req.method !== 'HEAD' ? { body } : {}),
    }),
  );
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}).listen(port, () => {
  console.log(`Paystack simulator on http://localhost:${port} (secret key: ${secretKey})`);
});
