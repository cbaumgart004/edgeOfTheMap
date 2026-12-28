// A database address with its SSL mode spelled out. pg already treats prefer,
// require and verify-ca as verify-full, but says so in a long warning in every
// new container, and its next major version will take them as weaker modes. So
// this changes nothing now and keeps the certificate checked then. An address
// that asks for libpq's own meaning, or for no SSL, is left alone.
export function strictSsl(address) {
  if (/[?&]uselibpqcompat=true(?=&|$)/.test(address)) return address
  return address.replace(/([?&]sslmode=)(?:prefer|require|verify-ca)(?=&|$)/, '$1verify-full')
}
