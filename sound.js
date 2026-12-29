"use strict";

// Generate short effects locally. Reuse the buffers for each playback event.
function railEffect(context, name) {
    const lengths = {rail: 4, surf: 8, impact: 1.2, bell: 2.4,
                     quack: .38, cluck: .23, peep: .18, pip: .12};
    const rate = context.sampleRate;
    const buffer = context.createBuffer(1, Math.round(rate * lengths[name]), rate);
    const samples = buffer.getChannelData(0);
    const tau = Math.PI * 2;
    let phase = 0, slow = 0, fast = 0;
    for (let i = 0; i < samples.length; i++) {
        const u = i / samples.length, t = i / rate;
        const noise = Math.random() * 2 - 1;
        slow += .035 * (noise - slow);
        fast += .32 * (noise - fast);
        const edge = Math.min(1, t * 300, (1 - u) * 120);
        let value;
        if (name === 'rail') {
            const cycle = t % .5;
            const hit = Math.exp(-34 * cycle) + (cycle > .12 ? .72 * Math.exp(-40 * (cycle - .12)) : 0);
            value = .48 * slow + hit * (.44 * fast + .18 * Math.sin(tau * 106 * t));
        } else if (name === 'surf') {
            const swell = .58 + .28 * Math.sin(tau * u) - .12 * Math.cos(3 * tau * u);
            value = (.6 * slow + .36 * fast) * swell;
        } else if (name === 'impact') {
            value = .54 * noise * Math.exp(-14 * t) + (slow + .38 * Math.sin(tau * (92 - 32 * t) * t)) * Math.exp(-5 * t);
        } else if (name === 'bell') {
            value = .33 * Math.exp(-2.8 * t) * (Math.sin(tau * 727 * t)
                + .53 * Math.sin(tau * 1709 * t) + .24 * Math.sin(tau * 2950 * t));
        } else {
            const small = name === 'peep' || name === 'pip';
            const hz = small ? (name === 'peep' ? 1780 : 2200) + 440 * Math.sin(Math.PI * u)
                             : (name === 'quack' ? 294 : 360) - 116 * u + 23 * fast;
            phase += tau * hz / rate;
            value = Math.sin(Math.PI * u) * (small ? .27 * Math.sin(phase)
                : .28 * Math.tanh(2.5 * Math.sin(phase)) + .15 * Math.sin(3 * phase) + .13 * fast);
        }
        samples[i] = edge * Math.max(-1, Math.min(1, value));
    }
    return buffer;
}
