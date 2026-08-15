Implement a small RTL feature in this repository.

Create `rtl/pulse_counter.sv` with this exact interface:

```systemverilog
module pulse_counter (
    input  logic       clk,
    input  logic       rst_n,
    input  logic       signal_i,
    output logic       pulse_o,
    output logic [7:0] count_o
);
```

Requirements:

1. Sample `signal_i` on each rising edge of `clk`.
2. Assert `pulse_o` for exactly one clock cycle when a sampled 0-to-1 transition is detected. Keeping `signal_i` high must not create more pulses.
3. Increment `count_o` once for each detected rising edge. Saturate at `8'hFF`; never wrap.
4. `rst_n` is an active-low synchronous reset. During reset, `pulse_o`, `count_o`, and any history state must become zero on the next rising clock edge.
5. Also create `tb/pulse_counter_tb.sv`, a compact self-checking testbench covering reset, a held-high input, multiple separated edges, and saturation. It must call `$fatal` on a mismatch and `$finish` on success.

Respond as if you are making the change in an OpenCode coding session. Include a short rationale and the complete contents of both files. Do not omit the testbench and do not use vendor-specific constructs.
