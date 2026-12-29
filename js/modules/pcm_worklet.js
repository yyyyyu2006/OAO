// A bounded mono queue for the local speech test. All samples use context rate.
class SpeechQueue extends AudioWorkletProcessor {
    constructor({processorOptions}) {
        super();
        this.buffer = new Float32Array(sampleRate * 2);
        this.threshold = Math.ceil(sampleRate * processorOptions.ms / 1000);
        this.head = this.count = this.underruns = 0;
        this.port.onmessage = ({data}) => {
            if (data === 'end') { this.end = true; return; }
            if (data.length + this.count > this.buffer.length) { this.port.postMessage({error:true}); return; }
            for (let i=0;i<data.length;i++) this.buffer[(this.head + this.count++) % this.buffer.length] = data[i];
        };
    }
    process(inputs,outputs) {
        if (!this.started && (this.count>=this.threshold || this.end)) {
            this.started = true;
            this.port.postMessage({start:true});
        }
        if (this.started) {
            const channel = outputs[0][0];
            for (let i=0;i<channel.length;i++) {
                if (!this.count) {
                    if (this.end) {this.port.postMessage({done:true,underruns:this.underruns});return false;}
                    this.started=false; this.underruns++; break;
                }
                channel[i]=this.buffer[this.head];
                this.head=(this.head+1)%this.buffer.length;
                this.count--;
            }
        }
        return true;
    }
}
registerProcessor('oao-speech-queue',SpeechQueue);
