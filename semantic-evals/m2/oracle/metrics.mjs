// Entity metrics are scoped to a single packet. A second citation for a fact
// does not count as another fact, but every citation is checked independently.
export function compare(expected, proposed) {
  const gold = new Set(expected.map(value => JSON.stringify(value)));
  const predictions = new Set(proposed.map(value => JSON.stringify(value)));
  const tp = [...predictions].filter(key => gold.has(key)).length;
  return rates({ tp, fp: predictions.size - tp, fn: gold.size - tp });
}

function rates({ tp, fp, fn }) {
  return {
    tp, fp, fn,
    precision: tp + fp ? tp / (tp + fp) : null,
    recall: tp + fn ? tp / (tp + fn) : null
  };
}

function mean(values) {
  // Include complete abstentions in recall when the fixture had relevant facts.
  const defined = values.filter(value => value !== null);
  return defined.length ? defined.reduce((sum, value) => sum + value, 0) / defined.length : null;
}

export function aggregate(rows) {
  const total = { tp: 0, fp: 0, fn: 0 };
  for (const row of rows) {
    total.tp += row.tp;
    total.fp += row.fp;
    total.fn += row.fn;
  }
  return {
    micro: rates(total),
    macro: {
      precision: mean(rows.map(row => row.precision)),
      recall: mean(rows.map(row => row.recall))
    }
  };
}
