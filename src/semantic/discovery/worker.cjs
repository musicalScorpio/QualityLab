// This file is also passed verbatim to an isolated Node process. No imports
// or file handles are available to the extraction functions.
function extract(role, evidence) {
  if (role === "single" || role === "relations") {
    const concepts = extract("concept", evidence);
    return [...concepts.filter(c => role === "single" || c.type !== "concept"),
      ...extract("rule", evidence), ...extract("workflow", evidence)];
  }
  const claims = [];
  for (const item of evidence) {
    const { id, kind, text } = item;
    function propose(type, subject, predicate, value, scope = "", condition = "", exception = "", unit = "") {
      claims.push({ evidence: id, type, subject, predicate, value, scope, condition, exception, unit });
    }
    if (role === "concept") {
      if (kind === "declaration") {
        propose("attribute", item.operation, "property", item.field, item.direction, "", "", item.dataType);
      } else if (kind === "requirement") {
        for (const match of text.matchAll(/\b(?:a|an|each|every|the)\s+([A-Za-z][\w-]*)/gi)) {
          if (!claims.some(c => c.evidence === id && c.subject === match[1])) {
            propose("concept", match[1], "named", match[1]);
          }
        }
        const definition = /^([A-Za-z][\w-]*) (?:means|is defined as) [\w -]+\.?$/.exec(text);
        if (definition && !claims.some(c => c.evidence === id && c.subject === definition[1])) {
          propose("concept", definition[1], "named", definition[1]);
        }
        const relation = /^(\w+) belongs to (\w+)\.?$/.exec(text);
        if (relation) propose("relationship", relation[1], "belongsTo", relation[2]);
      }
    }
    if (role === "rule") {
      if (kind === "declaration") {
        for (const [predicate, value] of Object.entries(item.constraints)) {
          propose("rule", item.field, predicate, JSON.stringify(value), item.operation + " " + item.direction, "", "", item.dataType);
        }
      }
      if (kind !== "requirement") continue;
      const limit = /^(?:A |An |Each |Every )?(\w+) (?:may|must) have (at most|at least|exactly) (\d{1,9}) ([\w -]+?)(?: unless ([\w -]+))?\.(?: (\w+) (?:is|are) exempt\.)?$/.exec(text);
      if (limit && !/\b(and|or|except|only|if|but|when|unless|until|while|after|before|provided|without)\b/i.test(limit[4])) {
        const [, actor, bound, number, resource, condition, exception] = limit;
        propose("rule", resource, { "at most": "maxCount", "at least": "minCount", exactly: "exactCount" }[bound],
          number, actor, condition ? "unless " + condition : "", exception, "count");
      }
      const permission = /^(?:A |An |Each )?(\w+) (must not|may|must) ([\w -]+)\.$/.exec(text);
      if (!limit && permission && !/\b(if|unless|except|and|or|have|not|only|transition|without|until|provided|when|but|excepting|while|before|after)\b/i.test(permission[3])) {
        propose("rule", permission[1], { "must not": "forbidden", may: "allowed", must: "obligatory" }[permission[2]], permission[3]);
      }
      const change = /^(\w+) (may|must not) transition from (\w+) to (\w+)\.$/.exec(text);
      if (change) propose("rule", change[1], change[2] === "may" ? "transition" : "forbidTransition", change[4], "", change[3]);
      const field = /^(?:A |An |Each |Every )?(\w+) requires (\w+)(?: when (\w+) is (\w+))?\.$/.exec(text);
      if (field) propose("rule", field[1], "requires", field[2], "", field[3] ? field[3] + " = " + field[4] : "");
      const compare = /^(\w+)\.(\w+) must be (less than|greater than|equal to) (\w+) in (\w+)\.$/.exec(text);
      if (compare) propose("rule", compare[2], { "less than": "lt", "greater than": "gt", "equal to": "eq" }[compare[3]], compare[4], compare[1], "", "", compare[5]);
    }
    if (role === "workflow" && kind === "navigation") {
      propose("workflow", item.from, "navigatesTo", item.to, item.actor);
    }
  }
  return claims;
}

function challenge(evidence, proposals) {
  const objections = [];
  for (const [index, proposal] of proposals.entries()) {
    const source = evidence.find(item => item.id === proposal.evidence);
    if (!source) objections.push({ index, reason: "uncited" });
    else if (source.kind === "navigation" && proposal.type !== "workflow") objections.push({ index, reason: "authority" });
    else if (source.text && /\b(exempt|except|unless)\b/i.test(source.text) &&
      proposal.type === "rule" && !proposal.condition && !proposal.exception) objections.push({ index, reason: "exception" });
    else if (source.text && /\b(must not|may not)\b/i.test(source.text) &&
      ["allowed", "obligatory", "transition"].includes(proposal.predicate)) objections.push({ index, reason: "negation" });
  }
  return objections;
}

if (typeof module !== "undefined" && process.argv[1] !== "--qualitylab-worker") {
  module.exports = { extract, challenge };
} else {
  let input = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", part => { input += part; });
  process.stdin.on("end", () => {
    const { role, evidence, proposals } = JSON.parse(input);
    const result = role === "probe" ? "ready" : role === "challenger" ? challenge(evidence, proposals) : extract(role, evidence);
    process.stdout.write(JSON.stringify(result));
  });
}
