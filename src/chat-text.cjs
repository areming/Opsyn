// What a chat platform's file (telegram.cjs) understands in a text besides Markdown's bold and code:
// a part between FOLD's two marks is shown folded and opens with a tap. The marks are private-use
// characters, so that nobody types them; plain() takes them out of everything that is not meant to fold.
const FOLD = ['\uE0F0', '\uE0F1'];
const plain = text => String(text).replaceAll(FOLD[0], '').replaceAll(FOLD[1], '');
const fold = text => FOLD[0] + plain(text) + FOLD[1];
module.exports = { FOLD, fold, plain };
