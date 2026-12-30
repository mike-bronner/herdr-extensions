def present($x): {has: true, v: $x};
def absent: {has: false};
def idarray: type == "array" and length > 0 and all(.[]; type == "object" and (.id | type) == "string") and ([.[].id] | unique | length) == length;
def kind: if idarray then "ids" elif type == "object" then "object" else "leaf" end;
def keyed: if kind == "ids" then map({key: .id, value: .}) | from_entries else . end;
def names: if kind == "ids" then [.[].id] else keys_unsorted end;
def name($w; $k): if ($k | length) == 0 then $w else "\($w): \($k | map(tostring) | join("."))" end;
def at($x): indices($x) | .[0];
def only($xs): [.[] | select(. as $x | $xs | indices($x) | length > 0)];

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
  def take($x): {has: $x.has, v: $x.v, kept: [], replaced: [], reordered: [], conflicts: []};
  def verb: if $t.has | not then "added" elif $o.has | not then "removed" else "changed" end;
  if $o == $t then take($o)
  elif $o.has and $t.has and ($o.v | kind) != "leaf" and ($o.v | kind) == ($t.v | kind) then
    ($o.v | kind) as $kind
    | ($o.v | keyed) as $om
    | ($t.v | keyed) as $tm
    | ($o.v | names) as $on
    | ($t.v | names) as $tn
    | (if $b != null and $b.has and ($b.v | kind) == "ids" then $b.v | names else null end) as $bn
    | (if $kind != "ids" then "theirs"
       elif $bn == null then (if $b == null and ($on | only($tn)) != ($tn | only($on)) then "lost" else "theirs" end)
       elif ($on | only($bn)) == ($bn | only($on)) then "theirs"
       elif ($tn | only($bn)) == ($bn | only($tn)) then "ours"
       else "lost" end) as $order
    | [(if $order == "ours" then place($tn; $on) else place($on; $tn) end)[] as $key
        | merge(child($b; $key; $kind);
            if $om | has($key) then present($om[$key]) else absent end;
            if $tm | has($key) then present($tm[$key]) else absent end;
            if $kind == "ids" then $key else $w end;
            if $kind == "ids" then [] else $k + [$key] end)
        | {key: $key, r: .}] as $parts
    | {has: true,
       v: ([$parts[] | select(.r.has) | {key, value: .r.v}] | from_entries | if $kind == "ids" then [.[]] else . end),
       kept: ((if $order == "ours" then ["changed order of \(name($w; $k))"] else [] end) + [$parts[].r.kept[]]),
       replaced: [$parts[].r.replaced[]],
       reordered: ((if $order == "lost" then [name($w; $k)] else [] end) + [$parts[].r.reordered[]]),
       conflicts: [$parts[].r.conflicts[]]}
  elif $b != null then
    if $o == $b then take($t)
    elif $t == $b then take($o) + {kept: ["\(verb) \(name($w; $k))"]}
    else take($o) + {conflicts: [name($w; $k)]}
    end
  elif $t.has | not then take($o) + {kept: ["added \(name($w; $k))"]}
  elif $o.has | not then take($t) + {replaced: ["added \(name($w; $k))"]}
  else take($t) + {replaced: ["changed \(name($w; $k))"]}
  end;

def norm: if kind == "ids" then {"": (map({key: .id, value: (. | norm)}) | from_entries)} elif type == "object" then map_values(norm) elif type == "array" then map(norm) else . end;
def leaves: norm | [paths(if type == "object" or type == "array" then length == 0 else true end) as $p | [$p, getpath($p)] | tojson];
def set: reduce .[] as $s ({}; .[$s] = true);
def distance($ol; $os): (leaves) as $bl | ($bl | set) as $bs | ([$ol[] | select($bs[.] | not)] | length) + ([$bl[] | select($os[.] | not)] | length);

$ours[0] as $o
| $theirs[0] as $t
| def plan($b): merge(if $b == null then null else present($b) end; present($o); present($t); "layout"; []) + {known: ($b != null)};
($o | leaves) as $ol
| ($ol | set) as $os
| [$bases[] | {base: ., d: distance($ol; $os)}] as $scored
| (if $scored == [] then [plan(null)]
   else ($scored | map(.d) | min) as $min | [$scored[] | select(.d == $min) | plan(.base)] end)
| sort_by([(.conflicts | length) > 0, (.kept + .replaced + .reordered | length)])
| .[0]
| {result: (if .conflicts == [] then .v else null end), same: (.v == $t), known, kept, replaced, reordered, conflicts}
