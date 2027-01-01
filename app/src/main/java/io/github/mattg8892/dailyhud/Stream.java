package io.github.mattg8892.dailyhud;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.IOException;

/** Puts an answer that arrives a few words at a time back together, and passes the words on meanwhile. */
final class Stream {

    private Stream() {}

    /** Reads to the end. The result has the same shape as an answer that came in one piece. */
    static Claude.Answer read(BufferedReader in, Claude.Partial partial) throws Exception {
        JSONObject message = new JSONObject();
        JSONArray content = new JSONArray();
        StringBuilder words = new StringBuilder();          // all the text so far
        StringBuilder text = new StringBuilder();           // the block it is on
        StringBuilder input = new StringBuilder();
        StringBuilder thought = new StringBuilder();
        boolean over = false;
        String line;
        while ((line = in.readLine()) != null) {
            if (!line.startsWith("data:")) continue;
            JSONObject e = new JSONObject(line.substring(5).trim());
            switch (e.optString("type")) {
                case "message_start":
                    message = e.getJSONObject("message");
                    break;
                case "content_block_start":
                    content.put(e.getInt("index"), e.getJSONObject("content_block"));
                    text.setLength(0);
                    input.setLength(0);
                    thought.setLength(0);
                    break;
                case "content_block_delta": {
                    JSONObject block = content.getJSONObject(e.getInt("index"));
                    JSONObject d = e.getJSONObject("delta");
                    switch (d.optString("type")) {
                        case "text_delta":
                            text.append(d.optString("text"));
                            words.append(d.optString("text"));
                            block.put("text", text.toString());
                            if (partial != null) partial.soFar(words.toString());
                            break;
                        case "input_json_delta":
                            input.append(d.optString("partial_json"));
                            break;
                        case "thinking_delta":
                            thought.append(d.optString("thinking"));
                            block.put("thinking", thought.toString());
                            break;
                        case "signature_delta":
                            block.put("signature", d.optString("signature"));
                            break;
                        case "citations_delta":
                            if (block.optJSONArray("citations") == null) block.put("citations", new JSONArray());
                            block.getJSONArray("citations").put(d.opt("citation"));
                            break;
                        default:
                    }
                    break;
                }
                case "content_block_stop":
                    if (input.length() > 0) { content.getJSONObject(e.getInt("index")).put("input", new JSONObject(input.toString())); input.setLength(0); }
                    break;
                case "message_delta":
                    if (e.getJSONObject("delta").has("stop_reason")) message.put("stop_reason", e.getJSONObject("delta").get("stop_reason"));
                    break;
                case "message_stop":
                    over = true;                             // read on to the real end, so the connection can be used again
                    break;
                case "error": {
                    boolean busy = "overloaded_error".equals(e.getJSONObject("error").optString("type"));
                    return new Claude.Answer(busy ? 529 : 500, new JSONObject().put("error", e.getJSONObject("error")));
                }
                default:
            }
        }
        if (!over) throw new IOException("cut off");
        return new Claude.Answer(200, message.put("content", content));
    }
}
