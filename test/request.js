// Exercise real Express middleware through Node HTTP streams without opening a socket.
const { IncomingMessage, ServerResponse } = require('node:http');
const { Duplex } = require('node:stream');

module.exports = function request(app, input, options = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(input);
    const chunks = [];
    const socket = new Duplex({ read() {}, write(chunk, encoding, done) { chunks.push(Buffer.from(chunk)); done(); } });
    socket.remoteAddress = '127.0.0.1';
    const req = new IncomingMessage(socket);
    req.url = url.pathname + url.search;
    req.method = options.method || 'GET';
    req.complete = true;
    req.httpVersion = '1.1';
    req.headers = Object.fromEntries(new Headers(options.headers).entries());
    req.headers.host = url.host;
    if (options.body !== undefined) req.headers['content-length'] = String(Buffer.byteLength(options.body));
    const res = new ServerResponse(req);
    res.assignSocket(socket);
    const timeout = setTimeout(() => reject(new Error('In-process request timed out')), 5000);
    res.once('finish', () => {
      clearTimeout(timeout);
      const raw = Buffer.concat(chunks).toString();
      const body = raw.slice(raw.indexOf('\r\n\r\n') + 4);
      resolve(new Response(body, { status: res.statusCode, headers: res.getHeaders() }));
      socket.destroy();
    });
    res.once('error', reject);
    app.handle(req, res);
    if (options.body !== undefined) req.push(Buffer.from(options.body));
    req.push(null);
  });
};
