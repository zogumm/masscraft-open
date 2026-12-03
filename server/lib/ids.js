const crypto = require('crypto');

module.exports = { newId: () => crypto.randomUUID() };
