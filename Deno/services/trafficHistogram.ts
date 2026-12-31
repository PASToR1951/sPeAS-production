// The same bucket boundaries drive the local controller and Prometheus.
// A bucket stores a count, never a sample or a reader identifier.
const bounds = [.025, .05, .1, .25, .5, .75, 1, 1.5, 2, 3, 5, 10, 30, Infinity];
export class Histogram {
  counts = bounds.map(() => 0);
  count = 0;
  sum = 0;
  observe(seconds: number) {
    this.count++;
    this.sum += seconds;
    this.counts[bounds.findIndex((x) => seconds <= x)]++;
  }
  p95() {
    let remaining = Math.ceil(this.count * .95);
    return bounds[this.counts.findIndex((count) => (remaining -= count) <= 0)];
  }
  lines(name: string, type?: string) {
    const label = type ? 'class="' + type + '"' : "";
    const group = label ? "{" + label + "}" : "";
    let total = 0;
    const values = this.counts.map((n, i) => {
      total += n;
      return `${name}_bucket{${label ? label + "," : ""}le="${
        Number.isFinite(bounds[i]) ? bounds[i] : "+Inf"
      }"} ${total}`;
    });
    return [
      ...values,
      `${name}_sum${group} ${this.sum}`,
      `${name}_count${group} ${this.count}`,
    ];
  }
}
