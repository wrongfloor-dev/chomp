// Chomp recording: hands the microphone samples to the page in blocks. Nothing is sent anywhere.
class ChompRec extends AudioWorkletProcessor {
  constructor() { super(); this.buf = []; this.n = 0 }
  process(inputs) {
    const inp = inputs[0];
    if (inp && inp.length) {
      this.buf.push(inp.map(c => c.slice())); this.n += inp[0].length;
      if (this.n >= 4096) {
        const ch = this.buf[0].length, out = Array.from({ length: ch }, () => new Float32Array(this.n)); let at = 0;
        for (const b of this.buf) { for (let c = 0; c < ch; c++) out[c].set(b[Math.min(c, b.length - 1)], at); at += b[0].length }
        this.port.postMessage(out); this.buf = []; this.n = 0;
      }
    }
    return true;
  }
}
registerProcessor('chomp-rec', ChompRec);
