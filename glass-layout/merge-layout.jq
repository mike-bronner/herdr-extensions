def present($x): {has: true, v: $x};
def absent: {has: false};
def idarray: type == "array" and length > 0 and all(.[]; type == "object" and (.id | type) == "string") and ([.[].id] | unique | length) == length;
def kind: if idarray then "ids" elif type == "object" then "object" else "leaf" end;
def keyed: if kind == "ids" then map({key: .id, value: .}) | from_entries else . end;
def names: if kind == "ids" then [.[].id] else keys_unsorted end;
def name($w; $k): if ($k | length) == 0 then $w else "\($w): \($k | map(tostring) | join("."))" end;
def at($x): indices($x) | .[0];

def child($x; $key; $kind):
  if $x == null then null
  elif $x.has and ($x.v | kind) == $kind then ($x.v | keyed) as $m | if $m | has($key) then present($m[$key]) else absent end
  else absent end;

def place($o; $t):
  reduce range(0; $o | length) as $i ($t;
    if at($o[$i]) != null then .
    else ([$o[:$i][] as $p | at($p) | select(. != null)] | last) as $after
      | if $after == null then [$o[$i]] + . else .[:$after + 1] + [$o[$i]] + .[$after + 1:] end
    end);

def merge($b; $o; $t; $w; $k):
  def take($x): {has: $x.has, v: $x.v, kept: [], replaced: [], conflicts: []};
  def verb: if $t.has | not then "added" elif $o.has | not then "removed" else "changed" end;
  if $o == $t then take($o)
  elif $o.has and $t.has and ($o.v | kind) != "leaf" and ($o.v | kind) == ($t.v | kind) then
    ($o.v | kind) as $kind
    | ($o.v | keyed) as $om
    | ($t.v | keyed) as $tm
    | [place($o.v | names; $t.v | names)[] as $key
        | merge(child($b; $key; $kind);
            if $om | has($key) then present($om[$key]) else absent end;
            if $tm | has($key) then present($tm[$key]) else absent end;
            if $kind == "ids" then $key else $w end;
            if $kind == "ids" then [] else $k + [$key] end)
        | {key: $key, r: .}] as $parts
    | {has: true,
       v: ([$parts[] | select(.r.has) | {key, value: .r.v}] | from_entries | if $kind == "ids" then [.[]] else . end),
       kept: [$parts[].r.kept[]],
       replaced: [$parts[].r.replaced[]],
       conflicts: [$parts[].r.conflicts[]]}
  elif $b != null then
    if $o == $b then take($t)
    elif $t == $b then take($o) + {kept: ["\(verb) \(name($w; $k))"]}
    else take($o) + {conflicts: [name($w; $k)]}
    end
  elif $t.has | not then take($o) + {kept: ["added \(name($w; $k))"]}
  elif $o.has | not then take($t)
  else take($t) + {replaced: [name($w; $k)]}
  end;

def norm: if kind == "ids" then {"": (map({key: .id, value: (. | norm)}) | from_entries)} elif type == "object" then map_values(norm) elif type == "array" then map(norm) else . end;
def leaves: norm | [paths(scalars) as $p | [$p, getpath($p)] | tojson];
def set: reduce .[] as $s ({}; .[$s] = true);
def closest($ours; $bases):
  ($ours | leaves) as $ol
  | ($ol | set) as $os
  | reduce range(0; $bases | length) as $i (null;
      ($bases[$i] | leaves) as $bl
      | (($bl | set) as $bs | ([$ol[] | select($bs[.] | not)] | length) + ([$bl[] | select($os[.] | not)] | length)) as $d
      | if . == null or $d < .d then {i: $i, d: $d} else . end)
  | if . == null then null else $bases[.i] end;

$ours[0] as $o
| $theirs[0] as $t
| closest($o; $bases) as $base
| merge(if $base == null then null else present($base) end; present($o); present($t); "layout"; [])
| {result: (if .conflicts == [] then .v else null end), same: (.v == $t), known: ($base != null), kept, replaced, conflicts}
