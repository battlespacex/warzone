import assert from "node:assert/strict";
import test from "node:test";
import { createS3EntryDocumentReader } from "../src/stratops-entry-document.js";

const owner = "123456789012";
const document = value => Buffer.from('<html><input id="wz-intro-accept">' + value + '</html>');

test("entry document reads coalesce and see a new upload after the cache expires", async () => {
    let calls = 0;
    let time = 0;
    const read = createS3EntryDocumentReader({
        owner, now: () => time,
        load: async expected => { assert.equal(expected, owner); return document(++calls); },
    });
    const first = await Promise.all([read(), read(), read()]);
    assert.deepEqual(first, [document(1), document(1), document(1)]);
    time = 10_001;
    assert.deepEqual(await read(), document(2));
});

test("expired HTML is not served when S3 fails or returns the wrong document", async () => {
    let time = 0;
    let result = document("previous");
    const read = createS3EntryDocumentReader({ owner, now: () => time, load: async () => result });
    await read();
    time = 10_001;
    result = Promise.reject(new Error("storage unavailable"));
    await assert.rejects(read(), /storage unavailable/);
    result = Buffer.from("<html>generic error</html>");
    await assert.rejects(read(), /Unexpected entry document/);
    result = document("recovered");
    assert.deepEqual(await read(), result);
});
