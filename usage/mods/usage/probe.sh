#!/bin/sh
LC_ALL=C
export LC_ALL

USAGE_URL=https://api.anthropic.com/api/oauth/usage
CODEX_USAGE_URL=https://chatgpt.com/backend-api/wham/usage
NL='
'

json_str() {
  printf '"%s"' "$(printf '%s' "$1" | tr -d '\000-\037' | sed 's/\\/\\\\/g; s/"/\\"/g')"
}

json_str_or_null() {
  if [ -n "$1" ]; then json_str "$1"; else printf 'null'; fi
}

fail() {
  printf '{"ok":false,"error":"%s","message":%s}' "$1" "$(json_str "$2")"
}

object_body() {
  tr -d '\n\r' | sed -n "s/.*\"$1\"[[:space:]]*:[[:space:]]*{\([^}]*\)}.*/\1/p"
}

string_field() {
  sed -n "s/.*\"$1\"[[:space:]]*:[[:space:]]*\"\([^\"]*\)\".*/\1/p"
}

number_field() {
  sed -n "s/.*\"$1\"[[:space:]]*:[[:space:]]*\([0-9][0-9.]*\).*/\1/p"
}

sha8() {
  if command -v shasum >/dev/null 2>&1; then
    printf '%s' "$1" | shasum -a 256 | cut -c1-8
  elif command -v sha256sum >/dev/null 2>&1; then
    printf '%s' "$1" | sha256sum | cut -c1-8
  else
    printf '%s' "$1" | openssl dgst -sha256 -r | cut -c1-8
  fi
}

claude_dirs() {
  for d in "$HOME/.claude" "$HOME"/.claude-*; do
    [ -d "$d" ] && printf '%s\n' "$d"
  done
  extra=${CLAUDE_CONFIG_DIR%/}
  case $extra in
    ''|"$HOME/.claude"|"$HOME"/.claude-*) ;;
    *) [ -d "$extra" ] && printf '%s\n' "$extra" ;;
  esac
}

account_meta() {
  dir=$1
  files="$dir/.claude.json"
  [ "$dir" = "$HOME/.claude" ] && files="$files$NL$HOME/.claude.json"
  printf '%s\n' "$files" | while IFS= read -r f; do
    [ -f "$f" ] || continue
    meta=$(tr -d '\n\r' < "$f" | awk "$META_AWK")
    [ -n "$meta" ] || continue
    printf '%s\n' "$meta"
    break
  done
}

META_AWK='
function val(s, k,   p, i, c, out) {
  p = index(s, "\"" k "\"")
  if (!p || p > 4000) return ""
  s = substr(s, p + length(k) + 2)
  if (!match(s, /^[ \t]*:[ \t]*"/)) return ""
  s = substr(s, RLENGTH + 1)
  out = ""
  for (i = 1; i <= length(s); i++) {
    c = substr(s, i, 1)
    if (c == "\"") return out
    if (c == "\\" && index("\"\\/", substr(s, i + 1, 1))) c = substr(s, ++i, 1)
    out = out c
  }
  return ""
}
{
  p = index($0, "\"oauthAccount\"")
  if (!p) exit
  s = substr($0, p)
  e = val(s, "emailAddress")
  if (e != "") printf "%s\n%s\n%s\n", e, val(s, "organizationName"), val(s, "planDisplayName")
}
'

decode_blob() {
  case $1 in
    *[!0-9a-fA-F]*|'') printf '%s' "$1" ;;
    *) printf '%s' "$1" | xxd -r -p 2>/dev/null ;;
  esac
}

pick_token() {
  dir=$1
  best_token=
  best_exp=-1
  best_sub=
  best_live=
  locked=
  malformed=
  services="Claude Code-credentials-$(sha8 "$dir")"
  [ "$dir" = "$HOME/.claude" ] && services="Claude Code-credentials$NL$services"
  if [ "$(uname -s)" = Darwin ] && command -v security >/dev/null 2>&1; then
    who=${USER:-$(id -un)}
    while IFS= read -r svc; do
      blob=$(security find-generic-password -a "$who" -s "$svc" -w 2>/dev/null)
      rc=$?
      if [ "$rc" -eq 0 ]; then
        consider_blob "$(decode_blob "$blob")"
      elif [ "$rc" -ne 44 ]; then
        locked=$rc
      fi
      blob=
      [ -n "$best_live" ] && break
    done <<EOF
$services
EOF
  fi
  if [ -z "$best_live" ] && [ -f "$dir/.credentials.json" ]; then
    consider_blob "$(cat "$dir/.credentials.json" 2>/dev/null)"
  fi
}

consider_blob() {
  seg=$(printf '%s' "$1" | object_body claudeAiOauth)
  if [ -z "$seg" ]; then
    malformed=1
    return 0
  fi
  token=$(printf '%s' "$seg" | string_field accessToken)
  exp=$(printf '%s' "$seg" | number_field expiresAt)
  exp=${exp%%.*}
  [ -n "$token" ] || { seg=; return 0; }
  [ -n "$exp" ] || exp=0
  live=
  { [ "$exp" -eq 0 ] || [ "$exp" -gt "$(($(date +%s) * 1000))" ]; } && live=1
  if [ -n "$live" ] || [ "$exp" -gt "$best_exp" ]; then
    best_live=$live
    best_token=$token
    best_exp=$exp
    best_sub=$(printf '%s' "$seg" | string_field subscriptionType)
  fi
  seg=
  token=
}

lower() {
  printf '%s' "$1" | tr '[:upper:]' '[:lower:]'
}

plan_label() {
  [ -n "$1" ] || return 0
  printf '%s%s' "$(printf '%s' "$1" | cut -c1 | tr '[:lower:]' '[:upper:]')" "$(printf '%s' "$1" | cut -c2-)"
}

claude_plan() {
  if [ -z "$1" ]; then
    [ -n "$3" ] && printf 'API'
    return 0
  fi
  if printf '%s' "$2" | grep -Eqx '[A-Za-z0-9]([A-Za-z0-9 .+-]{0,38}[A-Za-z0-9+])?'; then
    printf '%s' "$2"
    return 0
  fi
  case $1 in
    enterprise|team|max|pro) plan_label "$1" ;;
    *) printf 'API' ;;
  esac
}

claude_limits() {
  if [ -z "$best_token" ]; then
    if [ -n "$locked" ]; then
      fail keychain-locked "The login keychain is locked or refused access (security exit $locked). Unlock it on this machine."
    elif [ -n "$malformed" ]; then
      fail credentials-unreadable "The stored Claude Code sign-in is in a form the probe does not know."
    else
      fail no-token "No Claude Code sign-in was found for this folder."
    fi
    return 0
  fi
  now_ms=$(($(date +%s) * 1000))
  if [ "$best_exp" -gt 0 ] && [ "$best_exp" -le "$now_ms" ]; then
    best_token=
    printf '{"ok":false,"error":"idle","message":%s,"expiredAt":%s}' \
      "$(json_str "The sign-in token expired, so this account has been idle since. Claude Code refreshes it on next use.")" "$best_exp"
    return 0
  fi
  if ! command -v curl >/dev/null 2>&1; then
    best_token=
    fail no-curl "curl is not installed on this machine."
    return 0
  fi
  resp=$(printf 'Authorization: Bearer %s\n' "$best_token" | curl -sS -i --suppress-connect-headers --connect-timeout 5 -m 10 -H @- -H 'anthropic-version: 2023-06-01' -H 'anthropic-beta: oauth-2025-04-20' -H 'Accept: application/json' "$USAGE_URL" 2>&1)
  rc=$?
  best_token=
  if [ "$rc" -ne 0 ]; then
    fail network "The usage request failed: $(printf '%s' "$resp" | tail -n 1)"
    return 0
  fi
  split_response
  case $code in
    200) ;;
    401|403)
      if printf '%s' "$body" | grep -qi expired; then
        printf '{"ok":false,"error":"idle","message":%s,"expiredAt":null}' \
          "$(json_str "Anthropic says the sign-in token expired, so this account is idle. Claude Code refreshes it on next use.")"
      else
        fail token-rejected "Anthropic rejected the sign-in token (HTTP $code). Sign in again with /login."
      fi
      return 0 ;;
    429)
      rate_limited Anthropic
      return 0 ;;
    '') fail bad-response "The usage answer had no HTTP status line."; return 0 ;;
    *) fail http-error "The usage request returned HTTP $code."; return 0 ;;
  esac
  out=$(printf '%s' "$body" | tr -d '\n' | awk -v reset="$(credits_reset)" -v plan="$best_sub" "$JSON_AWK$USAGE_AWK")
  if [ -n "$out" ]; then printf '%s' "$out"; else fail bad-response "The usage answer had no readable limits list."; fi
}

credits_reset() {
  ym=$(date +%Y-%m)
  case $ym in [0-9][0-9][0-9][0-9]-[0-9][0-9]) ;; *) return 0 ;; esac
  y=${ym%-*}
  m=${ym#*-}
  m=${m#0}
  if [ "$m" -ge 12 ]; then y=$((y + 1)); m=1; else m=$((m + 1)); fi
  day=$(printf '%04d-%02d-01' "$y" "$m")
  z=$(date -j -f '%Y-%m-%d %H:%M:%S' "$day 00:00:00" +%z 2>/dev/null || date -d "$day 00:00:00" +%z 2>/dev/null)
  case $z in
    [-+][0-9][0-9][0-9][0-9]) printf '%sT00:00:00%s:%s' "$day" "${z%??}" "${z#???}" ;;
  esac
}

split_response() {
  resp=$(printf '%s\n' "$resp" | tr -d '\r')
  head=
  body=$resp
  while case $body in HTTP/*) true ;; *) false ;; esac; do
    case $body in
      *"$NL$NL"*) head=${body%%"$NL$NL"*}; body=${body#*"$NL$NL"} ;;
      *) head=$body; body= ;;
    esac
  done
  code=$(printf '%s\n' "$head" | sed -n '1s/^HTTP\/[0-9.]* \([0-9][0-9][0-9]\).*/\1/p')
}

rate_limited() {
  wait=$(printf '%s\n' "$head" | sed -n 's/^[Rr]etry-[Aa]fter:[[:space:]]*\([0-9][0-9]*\)[[:space:]]*$/\1/p' | head -n 1)
  [ "${wait:-0}" -gt 0 ] 2>/dev/null || wait=null
  printf '{"ok":false,"error":"rate-limited","message":%s,"retryAfter":%s}' \
    "$(json_str "$1 rate-limited the usage request. It is tried again on a later refresh.")" "$wait"
}

JSON_AWK='
function ws() { while (pos <= n && index(" \t", substr(s, pos, 1))) pos++ }
function pstring(   j, c) {
  if (substr(s, pos, 1) != "\"") { bad = 1; return "" }
  for (j = pos + 1; j <= n; j++) {
    c = substr(s, j, 1)
    if (c == "\\") { if (!index("\"\\/bfnrtu", substr(s, ++j, 1))) break; continue }
    if (c == "\"") { c = substr(s, pos + 1, j - pos - 1); pos = j + 1; return c }
  }
  bad = 1
  return ""
}
function pvalue(path,   c, k, i) {
  if (bad) return
  ws()
  c = substr(s, pos, 1)
  if (c == "{") {
    T[path] = "o"; pos++; ws()
    if (substr(s, pos, 1) == "}") { pos++; return }
    while (!bad) {
      ws(); k = pstring(); ws()
      if (substr(s, pos, 1) != ":") { bad = 1; return }
      pos++
      pvalue(path "." k)
      ws(); c = substr(s, pos++, 1)
      if (c == "}") return
      if (c != ",") bad = 1
    }
    return
  }
  if (c == "[") {
    T[path] = "a"; pos++; ws(); i = 0
    if (substr(s, pos, 1) == "]") { pos++; N[path] = 0; return }
    while (!bad) {
      pvalue(path "." i++)
      ws(); c = substr(s, pos++, 1)
      if (c == "]") { N[path] = i; return }
      if (c != ",") bad = 1
    }
    return
  }
  if (c == "\"") { V[path] = pstring(); T[path] = "s"; return }
  if (match(substr(s, pos), /^-?[0-9]+(\.[0-9]+)?([eE][-+]?[0-9]+)?/)) { T[path] = "n"; V[path] = substr(s, pos, RLENGTH); pos += RLENGTH; return }
  if (substr(s, pos, 4) == "true") { T[path] = "b"; V[path] = "true"; pos += 4; return }
  if (substr(s, pos, 5) == "false") { T[path] = "b"; V[path] = "false"; pos += 5; return }
  if (substr(s, pos, 4) == "null") { T[path] = "null"; pos += 4; return }
  bad = 1
}
function q(p) { return "\"" V[p] "\"" }
function str_or_null(p) { return T[p] == "s" ? q(p) : "null" }
function bool_or(p, d) { return T[p] == "b" ? V[p] : d }
'

USAGE_AWK='
function stamp(p) {
  if (!(p in T) || T[p] == "null") return "null"
  if (T[p] != "s" || V[p] !~ /^[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9:.]+(Z|[-+][0-9][0-9]:[0-9][0-9])$/) { bad = 1; return "null" }
  return q(p)
}
function money(p) {
  if (!(p in T) || T[p] == "null") return "null"
  if (T[p] != "o" || T[p ".amount_minor"] != "n" || T[p ".currency"] != "s" || T[p ".exponent"] != "n") { bad = 1; return "null" }
  return sprintf("{\"amountMinor\":%s,\"currency\":%s,\"exponent\":%s}", V[p ".amount_minor"], q(p ".currency"), V[p ".exponent"])
}
function minor(v) { return sprintf("{\"amountMinor\":%s,\"currency\":\"%s\",\"exponent\":%s}", v, cur, ex) }
function credit(on, pct, used, limit, resets) {
  return sprintf("{\"enabled\":%s,\"capped\":%s,\"usedPercent\":%s,\"used\":%s,\"limit\":%s,\"balance\":%s,\"autoReload\":%s,\"canPurchase\":%s,\"disabledReason\":%s,\"severity\":%s,\"resetsAt\":%s}", on ? "true" : "false", capped ? "true" : "false", pct, used, limit, balance, autoreload, canbuy, reason, severity, resets)
}
function reload(p) {
  if (T[p] == "b") return V[p]
  if (T[p] == "o" && T[p ".enabled"] == "b") return V[p ".enabled"]
  return "null"
}
{
  s = $0; n = length(s); pos = 1; bad = 0
  pvalue("")
  ws()
  if (bad || pos <= n || T[".limits"] != "a") exit
  out = ""
  for (i = 0; i < N[".limits"]; i++) {
    p = ".limits." i
    if (T[p ".kind"] != "s" || T[p ".percent"] != "n") exit
    item = sprintf("{\"kind\":%s,\"model\":%s,\"usedPercent\":%s,\"resetsAt\":%s,\"severity\":%s,\"active\":%s}", q(p ".kind"), str_or_null(p ".scope.model.display_name"), V[p ".percent"], stamp(p ".resets_at"), T[p ".severity"] == "s" ? q(p ".severity") : "\"normal\"", bool_or(p ".is_active", "false"))
    if (bad) exit
    out = out (i ? "," : "") item
  }
  balance = "null"; autoreload = "null"; canbuy = "false"; severity = "null"
  p = ".spend"
  if ((p in T) && T[p] == "o") {
    if (T[p ".enabled"] != "b") exit
    money(p ".used"); money(p ".limit")
    balance = money(p ".balance"); autoreload = reload(p ".auto_reload"); canbuy = bool_or(p ".can_purchase_credits", "false"); severity = str_or_null(p ".severity")
  } else if ((p in T) && T[p] != "null") exit
  credits = "null"
  e = ".extra_usage"
  if ((e in T) && T[e] != "null") {
    if (T[e] != "o" || T[e ".is_enabled"] != "b") exit
    if (!(T[e ".currency"] ~ /^(s|null)?$/) || !(T[e ".decimal_places"] ~ /^(n|null)?$/) || !(T[e ".monthly_limit"] ~ /^(n|null)?$/)) exit
    cur = T[e ".currency"] == "s" ? V[e ".currency"] : "USD"
    ex = T[e ".decimal_places"] == "n" ? V[e ".decimal_places"] : 2
    pro = plan == "pro" || plan == "max"
    on = V[e ".is_enabled"] == "true"
    capped = pro && ((T[e ".spend_limit_reached"] == "b" && V[e ".spend_limit_reached"] == "true") || (T[e ".disabled_reason"] == "s" && V[e ".disabled_reason"] == "org_spend_cap_reached"))
    reason = str_or_null(e ".disabled_reason")
    haslimit = T[e ".monthly_limit"] == "n"
    lim = V[e ".monthly_limit"] + 0
    hasused = T[e ".used_credits"] == "n"
    used = V[e ".used_credits"] + 0
    pct = T[e ".utilization"] == "n" ? V[e ".utilization"] : 0
    if (!pro && plan != "team" && plan != "enterprise") credits = "null"
    else if (!on && !(capped && haslimit && lim != 0)) credits = pro ? credit(0, 0, "null", haslimit ? minor(V[e ".monthly_limit"]) : "null", "null") : "null"
    else if (!haslimit) credits = (pro || hasused) ? credit(on, pct, hasused ? minor(V[e ".used_credits"]) : "null", "null", "null") : "null"
    else if (hasused) {
      if (T[e ".utilization"] != "n") pct = lim > 0 ? (used < 0 ? 0 : used > lim ? 100 : used / lim * 100) : 100
      credits = credit(on, pct, minor(V[e ".used_credits"]), minor(V[e ".monthly_limit"]), reset != "" ? "\"" reset "\"" : "null")
    }
  }
  if (bad) exit
  printf "{\"ok\":true,\"limits\":[%s],\"credits\":%s}", out, credits
}
'

account_label() {
  case $2 in
    ''|*"$1"*) printf '%s' "${1%%@*}" ;;
    *) printf '%s' "$2" ;;
  esac
}

claude_account() {
  dir=$1
  meta=$(account_meta "$dir")
  email=$(printf '%s\n' "$meta" | sed -n 1p)
  [ -n "$email" ] || return 0
  org=$(printf '%s\n' "$meta" | sed -n 2p)
  shown=$(printf '%s\n' "$meta" | sed -n 3p)
  pick_token "$dir"
  found=${best_token:+1}
  limits=$(claude_limits)
  best_token=
  [ -n "$limits" ] || limits=$(fail probe-error "The probe could not read this account's limits.")
  printf '{"agent":"claude","name":%s,"folder":%s,"label":%s,"email":%s,"organization":%s,"plan":%s,"planType":%s,"usage":%s}' \
    "$(json_str "${dir##*/}")" "$(json_str "$dir")" "$(json_str "$(account_label "$email" "$org")")" \
    "$(json_str "$email")" "$(json_str_or_null "$org")" "$(json_str_or_null "$(claude_plan "$best_sub" "$shown" "$found")")" "$(json_str_or_null "$(lower "$best_sub")")" "$limits"
}

is_codex_home() {
  [ -f "$1/auth.json" ] || [ -f "$1/config.toml" ] || [ -f "$1/version.json" ]
}

codex_dirs() {
  for d in "$HOME/.codex" "$HOME"/.codex-*; do
    is_codex_home "$d" && printf '%s\n' "$d"
  done
  extra=${CODEX_HOME%/}
  case $extra in
    ''|"$HOME/.codex"|"$HOME"/.codex-*) ;;
    *) is_codex_home "$extra" && printf '%s\n' "$extra" ;;
  esac
}

jwt_claims() {
  part=$(printf '%s' "$1" | cut -s -d. -f2 | tr '_-' '/+')
  case $((${#part} % 4)) in
    2) part="$part==" ;;
    3) part="$part=" ;;
  esac
  { printf '%s' "$part" | base64 -d 2>/dev/null || printf '%s' "$part" | openssl base64 -d -A 2>/dev/null; } | tr -d '\n\r'
  part=
}

codex_limits() {
  if [ ! -f "$dir/auth.json" ]; then
    if [ -f "$dir/config.toml" ] && grep -Eq '^[[:space:]]*cli_auth_credentials_store[[:space:]]*=[[:space:]]*"(keyring|auto)"' "$dir/config.toml"; then
      limits=$(fail keyring-store "Codex keeps this sign-in in the system keyring, which the probe does not read.")
    else
      limits=$(fail not-signed-in "Codex is not signed in for this folder. Sign in with codex login.")
    fi
    return 0
  fi
  token=$(printf '%s' "$auth" | string_field access_token)
  if [ -z "$token" ]; then
    if printf '%s' "$auth" | grep -q '"OPENAI_API_KEY"[[:space:]]*:[[:space:]]*"'; then
      limits=$(fail api-key "This Codex folder signs in with an API key, which has no plan limits.")
    else
      limits=$(fail credentials-unreadable "The stored Codex sign-in is in a form the probe does not know.")
    fi
    return 0
  fi
  exp=$(jwt_claims "$token" | number_field exp)
  exp=${exp%%.*}
  if [ -n "$exp" ] && [ "$exp" -le "$(date +%s)" ]; then
    token=
    limits=$(printf '{"ok":false,"error":"idle","message":%s,"expiredAt":%s}' \
      "$(json_str "The Codex sign-in token expired, so this account has been idle since. Codex refreshes it on next use.")" "$((exp * 1000))")
    return 0
  fi
  if ! command -v curl >/dev/null 2>&1; then
    token=
    limits=$(fail no-curl "curl is not installed on this machine.")
    return 0
  fi
  account_id=$(printf '%s' "$auth" | string_field account_id)
  resp=$({
    printf 'Authorization: Bearer %s\n' "$token"
    [ -n "$account_id" ] && printf 'chatgpt-account-id: %s\n' "$account_id"
  } | curl -sS -i --suppress-connect-headers --connect-timeout 5 -m 10 -H @- -H 'User-Agent: codex-cli' -H 'Accept: application/json' "$CODEX_USAGE_URL" 2>&1)
  rc=$?
  token=
  if [ "$rc" -ne 0 ]; then
    limits=$(fail network "The usage request failed: $(printf '%s' "$resp" | tail -n 1)")
    return 0
  fi
  split_response
  case $code in
    200) ;;
    401|403)
      if printf '%s' "$body" | grep -qi expired; then
        limits=$(printf '{"ok":false,"error":"idle","message":%s,"expiredAt":null}' \
          "$(json_str "OpenAI says the Codex sign-in token expired, so this account is idle. Codex refreshes it on next use.")")
      else
        limits=$(fail token-rejected "OpenAI rejected the Codex sign-in token (HTTP $code). Sign in again with codex login.")
      fi
      return 0 ;;
    429) limits=$(rate_limited OpenAI); return 0 ;;
    '') limits=$(fail bad-response "The usage answer had no HTTP status line."); return 0 ;;
    *) limits=$(fail http-error "The usage request returned HTTP $code."); return 0 ;;
  esac
  out=$(printf '%s' "$body" | tr -d '\n' | awk "$JSON_AWK$CODEX_AWK")
  if [ -z "$out" ]; then
    limits=$(fail bad-response "The usage answer had no readable rate limits.")
    return 0
  fi
  plan_type=${out%%"$NL"*}
  [ -n "$plan_type" ] && codex_plan=$plan_type
  limits=${out#*"$NL"}
}

CODEX_AWK='
function iso(t,   s, z, era, doe, yoe, y, doy, mp, d, m) {
  t = int(t); s = t % 86400; z = (t - s) / 86400 + 719468
  era = int(z / 146097); doe = z - era * 146097
  yoe = int((doe - int(doe / 1460) + int(doe / 36524) - int(doe / 146096)) / 365)
  doy = doe - (365 * yoe + int(yoe / 4) - int(yoe / 100))
  mp = int((5 * doy + 2) / 153); d = doy - int((153 * mp + 2) / 5) + 1
  m = mp < 10 ? mp + 3 : mp - 9; y = yoe + era * 400 + (m <= 2)
  return sprintf("\"%04d-%02d-%02dT%02d:%02d:%02dZ\"", y, m, d, int(s / 3600), int(s % 3600 / 60), s % 60)
}
function epoch(p) {
  if (!(p in T) || T[p] == "null") return "null"
  if (T[p] != "n" || V[p] !~ /^[0-9]+(\.[0-9]+)?$/) { bad = 1; return "null" }
  return iso(V[p])
}
function window(p, kind, name,   w) {
  if (!(p in T) || T[p] == "null") return
  if (T[p] != "o" || T[p ".used_percent"] != "n") { bad = 1; return }
  w = T[p ".limit_window_seconds"] == "n" ? V[p ".limit_window_seconds"] : "null"
  out = out (out == "" ? "" : ",") sprintf("{\"kind\":\"%s\",\"name\":%s,\"usedPercent\":%s,\"windowSeconds\":%s,\"resetsAt\":%s}", kind, name, V[p ".used_percent"], w, epoch(p ".reset_at"))
}
function group(p, name) {
  if (!(p in T) || T[p] == "null") return
  if (T[p] != "o") { bad = 1; return }
  window(p ".primary_window", "primary", name)
  window(p ".secondary_window", "secondary", name)
  if (T[p ".limit_reached"] == "b" && V[p ".limit_reached"] == "true") reached = "true"
}
{
  s = $0; n = length(s); pos = 1; bad = 0; out = ""; reached = "false"
  pvalue("")
  ws()
  if (bad || pos <= n || T[""] != "o") exit
  group(".rate_limit", "null")
  group(".code_review_rate_limit", "\"code_review\"")
  p = ".additional_rate_limits"
  if ((p in T) && T[p] == "a") {
    for (i = 0; i < N[p]; i++) group(p "." i ".rate_limit", str_or_null(p "." i ".limit_name"))
  } else if ((p in T) && T[p] != "null") exit
  credits = "null"
  p = ".credits"
  if ((p in T) && T[p] == "o") {
    if (T[p ".has_credits"] != "b") exit
    credits = sprintf("{\"hasCredits\":%s,\"unlimited\":%s,\"balance\":%s}", V[p ".has_credits"], bool_or(p ".unlimited", "false"), (T[p ".balance"] == "s" || T[p ".balance"] == "n") ? q(p ".balance") : "null")
  } else if ((p in T) && T[p] != "null") exit
  if (bad) exit
  printf "%s\n", (T[".plan_type"] == "s" ? V[".plan_type"] : "")
  if (out == "") printf "{\"ok\":false,\"error\":\"no-data\",\"message\":\"Codex reports no plan limits for this account.\"}"
  else printf "{\"ok\":true,\"limitReached\":%s,\"limits\":[%s],\"credits\":%s}", reached, out, credits
}
'

codex_account() {
  dir=$1
  auth=
  [ -f "$dir/auth.json" ] && auth=$(tr -d '\n\r' < "$dir/auth.json" 2>/dev/null)
  claims=$(jwt_claims "$(printf '%s' "$auth" | string_field id_token)")
  email=$(printf '%s' "$claims" | string_field email)
  codex_plan=$(printf '%s' "$claims" | string_field chatgpt_plan_type)
  claims=
  limits=
  codex_limits
  auth=
  token=
  [ -n "$limits" ] || limits=$(fail probe-error "The probe could not read this account's limits.")
  plan=$(plan_label "$codex_plan")
  label=${email%%@*}
  [ -n "$label" ] || label=${plan:-${dir##*/}}
  printf '{"agent":"codex","name":%s,"folder":%s,"label":%s,"email":%s,"organization":null,"plan":%s,"planType":%s,"usage":%s}' \
    "$(json_str "${dir##*/}")" "$(json_str "$dir")" "$(json_str "$label")" \
    "$(json_str_or_null "$email")" "$(json_str_or_null "$plan")" "$(json_str_or_null "$(lower "$codex_plan")")" "$limits"
}

accounts=
while IFS= read -r dir; do
  [ -n "$dir" ] || continue
  account=$(claude_account "$dir")
  [ -n "$account" ] && accounts="$accounts${accounts:+,}$account"
done <<EOF
$(claude_dirs)
EOF
while IFS= read -r dir; do
  [ -n "$dir" ] || continue
  account=$(codex_account "$dir")
  [ -n "$account" ] && accounts="$accounts${accounts:+,}$account"
done <<EOF
$(codex_dirs)
EOF

printf '{"version":1,"machine":{"host":%s,"os":%s},"generatedAt":"%s","accounts":[%s]}\n' \
  "$(json_str "$(uname -n)")" "$(json_str "$(uname -s)")" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$accounts"
