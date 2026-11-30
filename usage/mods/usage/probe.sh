#!/bin/sh
LC_ALL=C
export LC_ALL

USAGE_URL=https://api.anthropic.com/api/oauth/usage
CODEX_USAGE_URL=https://chatgpt.com/backend-api/wham/usage
OPENCODE_USAGE_URL=https://opencode.ai/inference/go/v1/usage
CURSOR_USAGE_URL=https://cursor.com/api/usage-summary
PROFILE_URL=https://api.anthropic.com/api/oauth/profile
COPILOT_USAGE_URL=https://api.github.com/copilot_internal/user
GROK_USAGE_URL=https://cli-chat-proxy.grok.com/v1/billing?format=credits
KIMI_USAGE_URL=https://api.kimi.com/coding/v1/usages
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

console_key() {
  if [ "$(uname -s)" = Darwin ] && command -v security >/dev/null 2>&1; then
    services="Claude Code-$(sha8 "$dir")"
    [ "$dir" = "$HOME/.claude" ] && services="Claude Code$NL$services"
    who=${USER:-$(id -un)}
    while IFS= read -r svc; do
      security find-generic-password -a "$who" -s "$svc" >/dev/null 2>&1 && return 0
    done <<EOF
$services
EOF
  fi
  files="$dir/.claude.json"
  [ "$dir" = "$HOME/.claude" ] && files="$files$NL$HOME/.claude.json"
  while IFS= read -r f; do
    [ -f "$f" ] && grep -q '"primaryApiKey"[[:space:]]*:[[:space:]]*"[^"]' "$f" && return 0
  done <<EOF
$files
EOF
  return 1
}

console_profile() {
  base=${ANTHROPIC_CONFIG_DIR:-${XDG_CONFIG_HOME:+$XDG_CONFIG_HOME/anthropic}}
  base=${base:-$HOME/.config/anthropic}
  name=$ANTHROPIC_PROFILE
  [ -n "$name" ] || name=$(tr -d ' \t\r\n' < "$base/active_config" 2>/dev/null)
  name=${name:-default}
  case $name in *[!A-Za-z0-9._-]*|.*) return 1 ;; esac
  config="$base/configs/$name.json"
  [ -f "$config" ] && tr -d '\n\r' < "$config" | grep -q '"type"[[:space:]]*:[[:space:]]*"user_oauth"' || return 1
  cred=$(tr -d '\n\r' < "$config" | string_field credentials_path)
  cred=${cred:-$base/credentials/$name.json}
  [ -f "$cred" ] && grep -q '[^[:space:]]' "$cred"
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
      "$(json_str "The sign-in token expired, so this account has been idle since. ${refresher:-Claude Code} refreshes it on next use.")" "$best_exp"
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
  if [ -z "$best_token$locked" ] && { console_key || console_profile; }; then
    limits=$(fail api-key "This Claude Code folder signs in through the Claude Console, which has no plan limits.")
  else
    limits=$(claude_limits)
  fi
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
  account_id=$(printf '%s' "$auth" | string_field account_id)
  codex_fetch
}

codex_fetch() {
  exp=$(jwt_claims "$token" | number_field exp)
  exp=${exp%%.*}
  if [ -n "$exp" ] && [ "$exp" -le "$(date +%s)" ]; then
    token=
    limits=$(printf '{"ok":false,"error":"idle","message":%s,"expiredAt":%s}' \
      "$(json_str "The Codex sign-in token expired, so this account has been idle since. ${refresher:-Codex} refreshes it on next use.")" "$((exp * 1000))")
    return 0
  fi
  if ! command -v curl >/dev/null 2>&1; then
    token=
    limits=$(fail no-curl "curl is not installed on this machine.")
    return 0
  fi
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
  out=$(printf '%s' "$body" | tr -d '\n' | awk "$JSON_AWK$ISO_AWK$CODEX_AWK")
  if [ -z "$out" ]; then
    limits=$(fail bad-response "The usage answer had no readable rate limits.")
    return 0
  fi
  plan_type=${out%%"$NL"*}
  [ -n "$plan_type" ] && codex_plan=$plan_type
  limits=${out#*"$NL"}
}

ISO_AWK='
function iso(t,   s, z, era, doe, yoe, y, doy, mp, d, m) {
  t = int(t); s = t % 86400; z = (t - s) / 86400 + 719468
  era = int(z / 146097); doe = z - era * 146097
  yoe = int((doe - int(doe / 1460) + int(doe / 36524) - int(doe / 146096)) / 365)
  doy = doe - (365 * yoe + int(yoe / 4) - int(yoe / 100))
  mp = int((5 * doy + 2) / 153); d = doy - int((153 * mp + 2) / 5) + 1
  m = mp < 10 ? mp + 3 : mp - 9; y = yoe + era * 400 + (m <= 2)
  return sprintf("\"%04d-%02d-%02dT%02d:%02d:%02dZ\"", y, m, d, int(s / 3600), int(s % 3600 / 60), s % 60)
}
'

CODEX_AWK='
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

OPENCODE_CREDS_AWK='
function clean(v) { gsub(/[\037\n]/, " ", v); return v }
{
  s = $0; n = length(s); pos = 1; bad = 0
  pvalue("")
  ws()
  if (bad || pos <= n || T[""] != "a") { print "unreadable"; exit }
  for (i = 0; i < N[""]; i++) {
    p = "." i
    if (V[p ".integrationID"] != "opencode" || V[p ".value.type"] != "oauth" || T[p ".value.access"] != "s" || V[p ".value.access"] == "") continue
    m = p ".value.metadata"
    id = V[m ".accountID"] "/" V[m ".orgID"]
    ends = T[p ".value.expires"] == "n" ? V[p ".value.expires"] : 0
    rank = (T[p ".active"] == "b" && V[p ".active"] == "true") ? 1 : 0
    if (id in best && (rank < R[id] || (rank == R[id] && ends + 0 <= E[id] + 0))) continue
    if (!(id in best)) order[++count] = id
    best[id] = p; R[id] = rank; E[id] = ends
  }
  for (k = 1; k <= count; k++) {
    p = best[order[k]]; m = p ".value.metadata"
    printf "%s\037%s\037%s\037%s\037%s\n", clean(order[k]), clean(V[m ".email"]), clean(V[m ".orgName"]), E[order[k]], V[p ".value.access"]
  }
}
'

OPENCODE_AWK='
function stamp(p) {
  if (!(p in T) || T[p] == "null") return "null"
  if (T[p] != "s" || V[p] !~ /^[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9:.]+(Z|[-+][0-9][0-9]:[0-9][0-9])$/) { bad = 1; return "null" }
  return q(p)
}
function window(name, kind,   p, pct) {
  p = ".usage." name
  if (!(p in T) || T[p] == "null") return
  if (T[p] != "o" || T[p ".percent"] != "n") { bad = 1; return }
  pct = (T[p ".status"] == "s" && V[p ".status"] == "rate-limited") ? 100 : V[p ".percent"]
  out = out (out == "" ? "" : ",") sprintf("{\"kind\":\"%s\",\"usedPercent\":%s,\"resetsAt\":%s}", kind, pct, stamp(p ".resetsAt"))
}
{
  s = $0; n = length(s); pos = 1; bad = 0; out = ""
  pvalue("")
  ws()
  if (bad || pos <= n || T[""] != "o" || T[".usage"] != "o") exit
  window("rolling", "rolling")
  window("weekly", "weekly")
  window("monthly", "monthly")
  if (bad) exit
  if (out == "") printf "{\"ok\":false,\"error\":\"no-data\",\"message\":\"OpenCode reports no Go usage windows for this key.\"}"
  else printf "{\"ok\":true,\"limits\":[%s]}", out
}
'

find_cli() {
  if command -v "$1" >/dev/null 2>&1; then command -v "$1"; return 0; fi
  for d in "$HOME/.opencode/bin" "$HOME/.local/bin" "$HOME/.bun/bin" /opt/homebrew/bin /usr/local/bin; do
    [ -x "$d/$1" ] && { printf '%s\n' "$d/$1"; return 0; }
  done
  return 1
}

opencode_limits() {
  now_ms=$(($(date +%s) * 1000))
  if [ "${expires:-0}" -gt 0 ] 2>/dev/null && [ "$expires" -le "$now_ms" ]; then
    printf '{"ok":false,"error":"idle","message":%s,"expiredAt":%s}' \
      "$(json_str "The OpenCode sign-in expired, so this account has been idle since. OpenCode refreshes it on next use.")" "$expires"
    return 0
  fi
  if ! command -v curl >/dev/null 2>&1; then
    fail no-curl "curl is not installed on this machine."
    return 0
  fi
  resp=$(printf 'Authorization: Bearer %s\n' "$token" | curl -sS -i --suppress-connect-headers --connect-timeout 5 -m 10 -H @- -H 'Accept: application/json' "$OPENCODE_USAGE_URL" 2>&1)
  rc=$?
  token=
  if [ "$rc" -ne 0 ]; then
    fail network "The usage request failed: $(printf '%s' "$resp" | tail -n 1)"
    return 0
  fi
  split_response
  case $code in
    200) ;;
    401) fail token-rejected "OpenCode rejected the sign-in (HTTP 401). Sign in again with opencode auth login."; return 0 ;;
    402|403)
      if printf '%s' "$body" | grep -q 'EntitlementError'; then
        fail no-go-plan "This OpenCode account has no Go subscription."
      else
        fail http-error "The usage request returned HTTP $code."
      fi
      return 0 ;;
    429) rate_limited OpenCode; return 0 ;;
    '') fail bad-response "The usage answer had no HTTP status line."; return 0 ;;
    *) fail http-error "The usage request returned HTTP $code."; return 0 ;;
  esac
  out=$(printf '%s' "$body" | tr -d '\n' | awk "$JSON_AWK$OPENCODE_AWK")
  if [ -n "$out" ]; then printf '%s' "$out"; else fail bad-response "The usage answer had no readable Go usage windows."; fi
}

opencode_account() {
  key_id=$(sha8 "$id")
  label=$org
  [ -n "$label" ] || label=${email%%@*}
  [ -n "$label" ] || label="OpenCode Go"
  limits=$(opencode_limits)
  token=
  printf '{"agent":"opencode","name":"opencode","folder":%s,"label":%s,"email":%s,"organization":%s,"keyId":%s,"plan":"Go","planType":"go","usage":%s}' \
    "$(json_str "opencode/$key_id")" "$(json_str "$label")" "$(json_str_or_null "$email")" "$(json_str_or_null "$org")" "$(json_str "$key_id")" "$limits"
}

opencode_accounts() {
  bin=$(find_cli opencode) || return 0
  creds=$("$bin" auth export --log-level error 2>/dev/null)
  rc=$?
  if [ "$rc" -ne 0 ]; then
    creds=
    printf '{"agent":"opencode","name":"opencode","folder":"opencode","label":"OpenCode Go","email":null,"organization":null,"keyId":null,"plan":"Go","planType":"go","usage":%s}' \
      "$(fail credentials-unreadable "OpenCode could not list its stored sign-ins (exit $rc).")"
    return 0
  fi
  list=$(printf '%s' "$creds" | tr -d '\n\r' | awk "$JSON_AWK$OPENCODE_CREDS_AWK")
  creds=
  if [ "$list" = unreadable ]; then
    list=
    printf '{"agent":"opencode","name":"opencode","folder":"opencode","label":"OpenCode Go","email":null,"organization":null,"keyId":null,"plan":"Go","planType":"go","usage":%s}' \
      "$(fail credentials-unreadable "OpenCode's stored sign-ins are in a form the probe does not know.")"
    return 0
  fi
  printf '%s\n' "$list" | {
    sep=
    us=$(printf '\037')
    while IFS=$us read -r id email org expires token; do
      [ -n "$id" ] || continue
      printf '%s%s' "$sep" "$(opencode_account)"
      token=
      sep=,
    done
  }
  list=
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

CURSOR_AWK='
function stamp(p) {
  if (!(p in T) || T[p] == "null") return "null"
  if (T[p] != "s" || V[p] !~ /^[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9:.]+(Z|[-+][0-9][0-9]:[0-9][0-9])$/) { bad = 1; return "null" }
  return q(p)
}
function bucket(field, kind,   p) {
  p = ".individualUsage.plan." field
  if (!(p in T) || T[p] == "null") return
  if (T[p] != "n") { bad = 1; return }
  out = out (out == "" ? "" : ",") sprintf("{\"kind\":\"%s\",\"usedPercent\":%s,\"resetsAt\":%s}", kind, V[p], reset)
}
{
  s = $0; n = length(s); pos = 1; bad = 0; out = ""
  pvalue("")
  ws()
  if (bad || pos <= n || T[""] != "o") exit
  reset = stamp(".billingCycleEnd")
  if (T[".individualUsage.plan"] == "o") {
    bucket("totalPercentUsed", "plan")
    bucket("apiPercentUsed", "api")
  }
  if (bad) exit
  printf "%s\n", (T[".membershipType"] == "s" ? V[".membershipType"] : "")
  if (out == "") printf "{\"ok\":false,\"error\":\"no-data\",\"message\":\"Cursor reports no plan usage for this account.\"}"
  else printf "{\"ok\":true,\"limits\":[%s]}", out
}
'

cursor_token() {
  token=
  locked=
  if [ "$(uname -s)" = Darwin ] && command -v security >/dev/null 2>&1; then
    token=$(security find-generic-password -a cursor-user -s cursor-access-token -w 2>/dev/null)
    rc=$?
    [ "$rc" -ne 0 ] && token=
    [ "$rc" -ne 0 ] && [ "$rc" -ne 44 ] && locked=$rc
    file=$HOME/.cursor/auth.json
  else
    data=${XDG_CONFIG_HOME%/}
    [ -n "$data" ] || data=$HOME/.config
    file=$data/cursor/auth.json
  fi
  if [ -z "$token" ] && [ -f "$file" ]; then
    token=$(tr -d '\n\r' < "$file" 2>/dev/null | string_field accessToken)
  fi
}

cursor_plan() {
  case $1 in
    '') ;;
    pro_plus|pro-plus) printf 'Pro+' ;;
    *) plan_label "$(printf '%s' "$1" | tr '_-' '  ')" ;;
  esac
}

cursor_limits() {
  if [ -z "$token" ]; then
    if [ -n "$locked" ]; then
      fail keychain-locked "The login keychain is locked or refused access (security exit $locked). Unlock it on this machine."
    else
      fail not-signed-in "The Cursor CLI is not signed in on this machine. Sign in with cursor-agent login."
    fi
    return 0
  fi
  if [ -z "$sub" ]; then
    token=
    fail credentials-unreadable "The stored Cursor sign-in is in a form the probe does not know."
    return 0
  fi
  if [ -n "$exp" ] && [ "$exp" -le "$(date +%s)" ]; then
    token=
    printf '{"ok":false,"error":"idle","message":%s,"expiredAt":%s}' \
      "$(json_str "The Cursor sign-in token expired, so this account has been idle since. The Cursor CLI refreshes it on next use.")" "$((exp * 1000))"
    return 0
  fi
  if ! command -v curl >/dev/null 2>&1; then
    token=
    fail no-curl "curl is not installed on this machine."
    return 0
  fi
  resp=$(printf 'Cookie: WorkosCursorSessionToken=%s%%3A%%3A%s\n' "${sub##*|}" "$token" | curl -sS -i --suppress-connect-headers --connect-timeout 5 -m 10 -H @- -H 'Accept: application/json' "$CURSOR_USAGE_URL" 2>&1)
  rc=$?
  token=
  if [ "$rc" -ne 0 ]; then
    fail network "The usage request failed: $(printf '%s' "$resp" | tail -n 1)"
    return 0
  fi
  split_response
  case $code in
    200) ;;
    401|403) fail token-rejected "Cursor rejected the sign-in (HTTP $code). Sign in again with cursor-agent login."; return 0 ;;
    429) rate_limited Cursor; return 0 ;;
    '') fail bad-response "The usage answer had no HTTP status line."; return 0 ;;
    *) fail http-error "The usage request returned HTTP $code."; return 0 ;;
  esac
  out=$(printf '%s' "$body" | tr -d '\n' | awk "$JSON_AWK$CURSOR_AWK")
  if [ -z "$out" ]; then
    fail bad-response "The usage answer had no readable plan usage."
    return 0
  fi
  plan_type=${out%%"$NL"*}
  printf '%s\n%s' "$plan_type" "${out#*"$NL"}"
}

cursor_account() {
  find_cli cursor-agent >/dev/null || return 0
  cursor_token
  claims=
  [ -n "$token" ] && claims=$(jwt_claims "$token")
  sub=$(printf '%s' "$claims" | string_field sub)
  exp=$(printf '%s' "$claims" | number_field exp)
  exp=${exp%%.*}
  claims=
  key_id=
  [ -n "$sub" ] && key_id=$(sha8 "$sub")
  out=$(cursor_limits)
  token=
  case $out in
    *"$NL"*) plan_type=${out%%"$NL"*}; limits=${out#*"$NL"} ;;
    *) plan_type=; limits=$out ;;
  esac
  printf '{"agent":"cursor","name":"cursor","folder":%s,"label":"Cursor","email":null,"organization":null,"keyId":%s,"plan":%s,"planType":%s,"usage":%s}' \
    "$(json_str "cursor/${key_id:-none}")" "$(json_str_or_null "$key_id")" "$(json_str_or_null "$(cursor_plan "$plan_type")")" "$(json_str_or_null "$(lower "$plan_type")")" "$limits"
}

PI_AWK='
function rec(k,   p) {
  p = "." k
  if (T[p] != "o" || V[p ".type"] != "oauth" || T[p ".access"] != "s" || V[p ".access"] == "") return
  printf "%s\037%s\037%s\037%s\n", k, (T[p ".expires"] == "n" ? V[p ".expires"] : 0), (T[p ".accountId"] == "s" ? V[p ".accountId"] : ""), V[p ".access"]
}
{
  s = $0; n = length(s); pos = 1; bad = 0
  pvalue("")
  ws()
  if (bad || pos <= n || T[""] != "o") { print "unreadable"; exit }
  rec("anthropic")
  rec("openai-codex")
}
'

PROFILE_AWK='
function line(p) { v = T[p] == "s" ? V[p] : ""; gsub(/\n/, " ", v); print v }
{
  s = $0; n = length(s); pos = 1; bad = 0
  pvalue("")
  if (bad || T[""] != "o") exit
  line(".account.email")
  line(".organization.name")
  line(".organization.organization_type")
  line(".organization.plan_display_name")
}
'

pi_dir() {
  d=${PI_CODING_AGENT_DIR%/}
  [ -n "$d" ] || d=$HOME/.pi/agent
  [ -f "$d/auth.json" ] && printf '%s\n' "$d"
}

pi_profile() {
  meta=
  now_ms=$(($(date +%s) * 1000))
  [ "${expires:-0}" -gt 0 ] 2>/dev/null && [ "$expires" -le "$now_ms" ] && return 0
  command -v curl >/dev/null 2>&1 || return 0
  resp=$(printf 'Authorization: Bearer %s\n' "$token" | curl -sS -i --suppress-connect-headers --connect-timeout 5 -m 10 -H @- -H 'anthropic-beta: oauth-2025-04-20' -H 'Accept: application/json' "$PROFILE_URL" 2>&1) || return 0
  split_response
  [ "$code" = 200 ] || return 0
  meta=$(printf '%s' "$body" | tr -d '\n' | awk "$JSON_AWK$PROFILE_AWK")
}

pi_claude() {
  refresher=Pi
  pi_profile
  email=$(printf '%s\n' "$meta" | sed -n 1p)
  org=$(printf '%s\n' "$meta" | sed -n 2p)
  kind=$(printf '%s\n' "$meta" | sed -n 3p)
  shown=$(printf '%s\n' "$meta" | sed -n 4p)
  sub=
  case $kind in claude_?*) sub=${kind#claude_} ;; esac
  best_token=$token
  best_exp=${expires:-0}
  best_sub=$sub
  locked=
  malformed=
  limits=$(claude_limits)
  best_token=
  token=
  label=Claude
  [ -n "$email" ] && label=$(account_label "$email" "$org")
  printf '{"agent":"claude","source":"pi","name":"pi","folder":%s,"label":%s,"email":%s,"organization":%s,"plan":%s,"planType":%s,"usage":%s}' \
    "$(json_str "$pidir#anthropic")" "$(json_str "$label")" "$(json_str_or_null "$email")" "$(json_str_or_null "$org")" \
    "$(json_str_or_null "$(claude_plan "$sub" "$shown" "")")" "$(json_str_or_null "$(lower "$sub")")" "$limits"
}

pi_codex() {
  refresher=Pi
  claims=$(jwt_claims "$token")
  email=$(printf '%s' "$claims" | string_field email)
  codex_plan=$(printf '%s' "$claims" | string_field chatgpt_plan_type)
  claims=
  limits=
  codex_fetch
  token=
  [ -n "$limits" ] || limits=$(fail probe-error "The probe could not read this account's limits.")
  plan=$(plan_label "$codex_plan")
  label=${email%%@*}
  [ -n "$label" ] || label=${plan:-Codex}
  printf '{"agent":"codex","source":"pi","name":"pi","folder":%s,"label":%s,"email":%s,"organization":null,"plan":%s,"planType":%s,"usage":%s}' \
    "$(json_str "$pidir#openai-codex")" "$(json_str "$label")" "$(json_str_or_null "$email")" "$(json_str_or_null "$plan")" "$(json_str_or_null "$(lower "$codex_plan")")" "$limits"
}

pi_accounts() {
  pidir=$(pi_dir) || return 0
  list=$(tr -d '\n\r' < "$pidir/auth.json" 2>/dev/null | awk "$JSON_AWK$PI_AWK")
  [ "$list" = unreadable ] && list=
  printf '%s\n' "$list" | {
    sep=
    us=$(printf '\037')
    while IFS=$us read -r provider expires account_id token; do
      case $provider in
        anthropic) printf '%s%s' "$sep" "$(pi_claude)" ;;
        openai-codex) printf '%s%s' "$sep" "$(pi_codex)" ;;
        *) continue ;;
      esac
      token=
      sep=,
    done
  }
  list=
}

COPILOT_USERS_AWK='
{
  s = $0; n = length(s); pos = 1; bad = 0
  pvalue("")
  ws()
  if (bad || pos <= n || T[""] != "o") { print "unreadable"; exit }
  p = ".loggedInUsers"
  if (T[p] != "a") exit
  for (i = 0; i < N[p]; i++) {
    h = V[p "." i ".host"]; l = V[p "." i ".login"]
    if (T[p "." i ".host"] != "s" || T[p "." i ".login"] != "s" || l == "" || (h SUBSEP l) in seen) continue
    seen[h SUBSEP l] = 1
    printf "%s\037%s\n", h, l
  }
}
'

COPILOT_AWK='
function num(p) { return T[p] == "n" ? V[p] + 0 : "" }
{
  s = $0; n = length(s); pos = 1; bad = 0
  pvalue("")
  ws()
  if (bad || pos <= n || T[""] != "o") exit
  printf "%s\n", (T[".copilot_plan"] == "s" ? V[".copilot_plan"] : "")
  qs = ".quota_snapshots.premium_interactions"
  if (T[qs] != "o") { printf "{\"ok\":false,\"error\":\"no-data\",\"message\":\"GitHub reports no Copilot allowance for this account.\"}"; exit }
  credits = T[".token_based_billing"] == "b" && V[".token_based_billing"] == "true"
  kind = credits ? "ai_credits" : "premium_requests"
  label = credits ? "Credits" : "Premium"
  if (T[qs ".unlimited"] == "b" && V[qs ".unlimited"] == "true") {
    printf "{\"ok\":true,\"limits\":[],\"credits\":{\"label\":\"%s\",\"unlimited\":true}}", label
    exit
  }
  left = num(qs ".percent_remaining")
  if (left != "") used = 100 - left
  else {
    total = num(qs ".entitlement"); rest = num(qs ".remaining")
    if (total == "" || rest == "" || total <= 0) exit
    used = (total - rest) * 100 / total
  }
  if (used < 0) used = 0
  if (used > 100) used = 100
  if (T[".quota_reset_date_utc"] == "s" && V[".quota_reset_date_utc"] ~ /^[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9:.]+(Z|[-+][0-9][0-9]:[0-9][0-9])$/) reset = q(".quota_reset_date_utc")
  else if (T[".quota_reset_date"] == "s" && V[".quota_reset_date"] ~ /^[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]$/) reset = "\"" V[".quota_reset_date"] "T00:00:00Z\""
  else reset = "null"
  printf "{\"ok\":true,\"limits\":[{\"kind\":\"%s\",\"usedPercent\":%s,\"resetsAt\":%s}],\"credits\":null}", kind, used, reset
}
'

copilot_plan() {
  case $1 in
    '') ;;
    individual) printf 'Pro' ;;
    individual_pro) printf 'Pro+' ;;
    *) plan_label "$(printf '%s' "$1" | tr '_-' '  ')" ;;
  esac
}

copilot_limits() {
  if [ "$(uname -s)" != Darwin ]; then
    fail unsupported-store "The probe reads Copilot CLI sign-ins only from the macOS keychain."
    return 0
  fi
  if [ "$host" != https://github.com ]; then
    fail unsupported-host "The probe reads Copilot usage only for github.com sign-ins."
    return 0
  fi
  token=$(security find-generic-password -s copilot-cli -a "$host:$login:github" -w 2>/dev/null)
  rc=$?
  if [ "$rc" -ne 0 ] || [ -z "$token" ]; then
    token=
    if [ "$rc" -eq 44 ] || [ "$rc" -eq 0 ]; then
      fail not-signed-in "The Copilot CLI has no stored sign-in for $login. Sign in with copilot login."
    else
      fail keychain-locked "The login keychain is locked or refused access (security exit $rc). Unlock it on this machine."
    fi
    return 0
  fi
  if ! command -v curl >/dev/null 2>&1; then
    token=
    fail no-curl "curl is not installed on this machine."
    return 0
  fi
  resp=$(printf 'Authorization: token %s\n' "$token" | curl -sS -i --suppress-connect-headers --connect-timeout 5 -m 10 -H @- -H 'Accept: application/json' -H 'User-Agent: herdr-usage-mod' -H 'X-GitHub-Api-Version: 2025-04-01' "$COPILOT_USAGE_URL" 2>&1)
  rc=$?
  token=
  if [ "$rc" -ne 0 ]; then
    fail network "The usage request failed: $(printf '%s' "$resp" | tail -n 1)"
    return 0
  fi
  split_response
  case $code in
    200) ;;
    401) fail token-rejected "GitHub rejected the Copilot sign-in (HTTP 401). Sign in again with copilot login."; return 0 ;;
    403|404) fail no-copilot "GitHub says this account has no Copilot access (HTTP $code)."; return 0 ;;
    429) rate_limited GitHub; return 0 ;;
    '') fail bad-response "The usage answer had no HTTP status line."; return 0 ;;
    *) fail http-error "The usage request returned HTTP $code."; return 0 ;;
  esac
  out=$(printf '%s' "$body" | tr -d '\n' | awk "$JSON_AWK$COPILOT_AWK")
  case $out in
    *"$NL"?*) printf '%s' "$out" ;;
    *) fail bad-response "The usage answer had no readable Copilot allowance." ;;
  esac
}

copilot_account() {
  key_id=$(sha8 "$host:$login")
  out=$(copilot_limits)
  case $out in
    *"$NL"*) plan_type=${out%%"$NL"*}; limits=${out#*"$NL"} ;;
    *) plan_type=; limits=$out ;;
  esac
  printf '{"agent":"copilot","name":"copilot","folder":%s,"label":%s,"email":null,"organization":null,"keyId":%s,"plan":%s,"planType":%s,"usage":%s}' \
    "$(json_str "copilot/$key_id")" "$(json_str "$login")" "$(json_str "$key_id")" "$(json_str_or_null "$(copilot_plan "$plan_type")")" "$(json_str_or_null "$(lower "$plan_type")")" "$limits"
}

copilot_accounts() {
  find_cli copilot >/dev/null || return 0
  config=$HOME/.copilot/config.json
  users=
  [ -f "$config" ] && users=$(grep -v '^[[:space:]]*//' "$config" | tr -d '\n\r' | awk "$JSON_AWK$COPILOT_USERS_AWK")
  if [ -z "$users" ] || [ "$users" = unreadable ]; then
    printf '{"agent":"copilot","name":"copilot","folder":"copilot","label":"Copilot","email":null,"organization":null,"keyId":null,"plan":null,"planType":null,"usage":%s}' \
      "$(fail not-signed-in "The Copilot CLI is not signed in on this machine. Sign in with copilot login.")"
    return 0
  fi
  printf '%s\n' "$users" | {
    sep=
    us=$(printf '\037')
    while IFS=$us read -r host login; do
      [ -n "$login" ] || continue
      printf '%s%s' "$sep" "$(copilot_account)"
      sep=,
    done
  }
}

GROK_AUTH_AWK='
function pick(k,   p) {
  p = "." k
  if (T[p] != "o" || T[p ".key"] != "s" || V[p ".key"] == "") return 0
  printf "%s\037%s\037%s\037%s\037%s\n", (index(k, "https://auth.x.ai::") == 1 ? "supergrok" : "legacy"), (T[p ".expires_at"] == "n" ? V[p ".expires_at"] : ""), (T[p ".email"] == "s" ? V[p ".email"] : ""), (T[p ".user_id"] == "s" ? V[p ".user_id"] : ""), V[p ".key"]
  return 1
}
{
  s = $0; n = length(s); pos = 1; bad = 0
  pvalue("")
  ws()
  if (bad || pos <= n || T[""] != "o") { print "unreadable"; exit }
  for (k in T) if (k ~ /\.key$/) {
    name = substr(k, 2, length(k) - 5)
    if (index(name, "https://auth.x.ai::") == 1 && pick(name)) exit
  }
  for (k in T) if (k ~ /\.key$/) {
    name = substr(k, 2, length(k) - 5)
    if (name == "https://accounts.x.ai/sign-in" && pick(name)) exit
  }
}
'

GROK_AWK='
function stamp(p) {
  if (T[p] != "s" || V[p] !~ /^[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9:.]+(Z|[-+][0-9][0-9]:[0-9][0-9])$/) return "null"
  return q(p)
}
function cents(p) {
  if (T[p] == "o") p = p ".val"
  return (T[p] == "n" && V[p] ~ /^[0-9]+$/) ? V[p] + 0 : ""
}
function add(kind, used, reset) {
  if (used > 100) used = 100
  out = out (out == "" ? "" : ",") sprintf("{\"kind\":\"%s\",\"usedPercent\":%s,\"resetsAt\":%s}", kind, used, reset)
}
{
  s = $0; n = length(s); pos = 1; bad = 0; out = ""
  pvalue("")
  ws()
  if (bad || pos <= n || T[""] != "o") exit
  printf "%s\n", (T[".subscriptionTier"] == "s" ? V[".subscriptionTier"] : "")
  c = ".config"
  if (T[c] != "o") { printf "{\"ok\":false,\"error\":\"no-data\",\"message\":\"Grok reports no plan usage for this account.\"}"; exit }
  bare = !((c ".creditUsagePercent") in T) && !((c ".used") in T) && !((c ".monthlyLimit") in T)
  weekly = toupper(V[c ".currentPeriod.type"]) ~ /WEEK/
  used = ""
  pct = V[c ".creditUsagePercent"] + 0
  if (T[c ".creditUsagePercent"] == "n" && pct >= 0 && pct <= 100) used = pct
  else if (weekly && cents(c ".used") != "" && cents(c ".monthlyLimit") > 0) used = cents(c ".used") * 100 / cents(c ".monthlyLimit")
  else if (weekly && bare) used = 0
  if (used != "") add("weekly", used, stamp(c ".currentPeriod.end") != "null" ? stamp(c ".currentPeriod.end") : stamp(c ".billingPeriodEnd"))
  else if (!weekly && cents(c ".used") != "" && cents(c ".monthlyLimit") > 0) add("monthly", cents(c ".used") * 100 / cents(c ".monthlyLimit"), stamp(c ".billingPeriodEnd") != "null" ? stamp(c ".billingPeriodEnd") : stamp(c ".currentPeriod.end"))
  if (out == "") printf "{\"ok\":false,\"error\":\"no-data\",\"message\":\"Grok reports no plan usage for this account.\"}"
  else printf "{\"ok\":true,\"limits\":[%s]}", out
}
'

grok_limits() {
  if [ -z "$token" ]; then
    fail not-signed-in "The Grok CLI is not signed in on this machine. Sign in with grok login."
    return 0
  fi
  if [ -n "$expires" ]; then
    exp=${expires%%.*}
    [ "$exp" -gt 100000000000 ] 2>/dev/null && exp=$((exp / 1000))
    if [ "$exp" -le "$(date +%s)" ] 2>/dev/null; then
      token=
      printf '{"ok":false,"error":"idle","message":%s,"expiredAt":%s}' \
        "$(json_str "The Grok sign-in token expired, so this account has been idle since. The Grok CLI refreshes it on next use.")" "$((exp * 1000))"
      return 0
    fi
  fi
  if ! command -v curl >/dev/null 2>&1; then
    token=
    fail no-curl "curl is not installed on this machine."
    return 0
  fi
  resp=$(printf 'Authorization: Bearer %s\n' "$token" | curl -sS -i --suppress-connect-headers --connect-timeout 5 -m 10 -H @- -H 'x-xai-token-auth: xai-grok-cli' -H 'Accept: application/json' "$GROK_USAGE_URL" 2>&1)
  rc=$?
  token=
  if [ "$rc" -ne 0 ]; then
    fail network "The usage request failed: $(printf '%s' "$resp" | tail -n 1)"
    return 0
  fi
  split_response
  case $code in
    200) ;;
    401|403) fail token-rejected "xAI rejected the Grok sign-in (HTTP $code). Sign in again with grok login."; return 0 ;;
    429) rate_limited xAI; return 0 ;;
    '') fail bad-response "The usage answer had no HTTP status line."; return 0 ;;
    *) fail http-error "The usage request returned HTTP $code."; return 0 ;;
  esac
  out=$(printf '%s' "$body" | tr -d '\n' | awk "$JSON_AWK$GROK_AWK")
  case $out in
    *"$NL"?*) printf '%s' "$out" ;;
    *) fail bad-response "The usage answer had no readable Grok usage." ;;
  esac
}

grok_account() {
  find_cli grok >/dev/null || return 0
  dir=${GROK_HOME%/}
  [ -n "$dir" ] || dir=$HOME/.grok
  found=
  [ -f "$dir/auth.json" ] && found=$(tr -d '\n\r' < "$dir/auth.json" 2>/dev/null | awk "$JSON_AWK$GROK_AUTH_AWK")
  if [ "$found" = unreadable ]; then
    found=
    printf '{"agent":"grok","name":"grok","folder":%s,"label":"Grok","email":null,"organization":null,"keyId":null,"plan":null,"planType":null,"usage":%s}' \
      "$(json_str "$dir")" "$(fail credentials-unreadable "The stored Grok sign-in is in a form the probe does not know.")"
    return 0
  fi
  us=$(printf '\037')
  printf '%s\n' "$found" | {
    IFS=$us read -r entry expires email user_id token
    case $token in xai-*) exit 0 ;; esac
    key_id=
    [ -n "$user_id$email" ] && key_id=$(sha8 "${user_id:-$email}")
    out=$(grok_limits)
    token=
    case $out in
      *"$NL"*) plan_type=${out%%"$NL"*}; limits=${out#*"$NL"} ;;
      *) plan_type=; limits=$out ;;
    esac
    plan=$plan_type
    [ -n "$plan" ] || { [ "$entry" = supergrok ] && plan=SuperGrok; }
    label=${email%%@*}
    [ -n "$label" ] || label=Grok
    printf '{"agent":"grok","name":"grok","folder":%s,"label":%s,"email":%s,"organization":null,"keyId":%s,"plan":%s,"planType":%s,"usage":%s}' \
      "$(json_str "$dir")" "$(json_str "$label")" "$(json_str_or_null "$email")" "$(json_str_or_null "$key_id")" "$(json_str_or_null "$plan")" "$(json_str_or_null "$(lower "$plan_type" | tr ' ' '_')")" "$limits"
  }
  found=
}

KIRO_AWK='
function num(p) { return T[p] == "n" ? V[p] + 0 : "" }
{
  s = $0; n = length(s); pos = 1; bad = 0
  pvalue("")
  ws()
  if (bad || pos <= n || T[""] != "o" || T[".usageBreakdownList"] != "a") exit
  found = ""
  for (i = 0; i < N[".usageBreakdownList"]; i++) {
    p = ".usageBreakdownList." i
    if (V[p ".resourceType"] != "CREDIT") continue
    if (found != "") { print "several"; exit }
    found = p
  }
  if (found == "") { print "none"; exit }
  p = found
  limit = num(p ".usageLimitWithPrecision")
  total = num(p ".currentUsageWithPrecision")
  over = (p ".currentOveragesWithPrecision") in T ? num(p ".currentOveragesWithPrecision") : 0
  if (limit == "" || total == "" || over == "" || limit < 0 || total < 0 || over < 0 || over > total) { print "bad"; exit }
  if (T[p ".bonuses"] == "a" && N[p ".bonuses"] > 0) { print "bonus"; exit }
  if (limit == 0) { print "none"; exit }
  used = total - over
  if (used > limit) { print "bad"; exit }
  reset = (p ".nextDateReset") in T ? num(p ".nextDateReset") : num(".nextDateReset")
  if (reset == "" || reset < 1000000000 || reset > 4102444800) { print "bad"; exit }
  printf "ok\n%s\n%d\n", used * 100 / limit, reset
}
'

kiro_db() {
  if [ -n "$KIRO_DATA_DIR" ]; then printf '%s\n' "${KIRO_DATA_DIR%/}/data.sqlite3"
  elif [ "$(uname -s)" = Darwin ]; then printf '%s\n' "$HOME/Library/Application Support/kiro-cli/data.sqlite3"
  else
    d=${XDG_DATA_HOME%/}
    [ -n "$d" ] || d=$HOME/.local/share
    printf '%s\n' "$d/kiro-cli/data.sqlite3"
  fi
}

kiro_limits() {
  if [ ! -f "$db" ]; then
    fail not-signed-in "The Kiro CLI is not signed in on this machine. Sign in with kiro-cli login."
    return 0
  fi
  if ! command -v sqlite3 >/dev/null 2>&1; then
    fail no-sqlite3 "sqlite3 is not installed, so the probe cannot read the Kiro CLI's sign-in."
    return 0
  fi
  token=$(sqlite3 -readonly "$db" "SELECT value FROM auth_kv WHERE key = 'kirocli:odic:token'" 2>/dev/null | tr -d '\n\r' | string_field access_token)
  if [ -z "$token" ]; then
    fail not-signed-in "The Kiro CLI has no stored sign-in on this machine. Sign in with kiro-cli login."
    return 0
  fi
  profile=$(sqlite3 -readonly "$db" "SELECT value FROM state WHERE key = 'api.codewhisperer.profile'" 2>/dev/null | tr -d '\n\r')
  arn=
  if [ -n "$profile" ]; then
    arn=$(printf '%s' "$profile" | string_field arn)
    case $arn in
      arn:aws:codewhisperer:*:*:profile/?*) ;;
      *) token=; fail unsupported-region "The Kiro CLI's profile is in a form the probe does not know."; return 0 ;;
    esac
  fi
  region=us-east-1
  [ -n "$arn" ] && region=$(printf '%s' "$arn" | cut -d: -f4)
  case $region in
    us-east-1) url=https://codewhisperer.us-east-1.amazonaws.com/ ;;
    eu-central-1) url=https://q.eu-central-1.amazonaws.com/ ;;
    *) token=; fail unsupported-region "The probe reads Kiro usage only for the us-east-1 and eu-central-1 profiles."; return 0 ;;
  esac
  if ! command -v curl >/dev/null 2>&1; then
    token=
    fail no-curl "curl is not installed on this machine."
    return 0
  fi
  data='{}'
  [ -n "$arn" ] && data=$(printf '{"profileArn":%s}' "$(json_str "$arn")")
  resp=$(printf 'Authorization: Bearer %s\n' "$token" | curl -sS -i --suppress-connect-headers --connect-timeout 5 -m 10 -H @- -H 'Content-Type: application/x-amz-json-1.0' -H 'X-Amz-Target: AmazonCodeWhispererService.GetUsageLimits' --data "$data" "$url" 2>&1)
  rc=$?
  token=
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
          "$(json_str "The Kiro CLI's sign-in token expired, so this account is idle. The Kiro CLI refreshes it on next use.")"
      else
        fail token-rejected "Kiro rejected the sign-in (HTTP $code). Sign in again with kiro-cli login."
      fi
      return 0 ;;
    429) rate_limited Kiro; return 0 ;;
    '') fail bad-response "The usage answer had no HTTP status line."; return 0 ;;
    *) fail http-error "The usage request returned HTTP $code."; return 0 ;;
  esac
  out=$(printf '%s' "$body" | tr -d '\n' | awk "$JSON_AWK$KIRO_AWK")
  case $(printf '%s\n' "$out" | sed -n 1p) in
    ok)
      pct=$(printf '%s\n' "$out" | sed -n 2p)
      reset=$(printf '%s\n' "$out" | sed -n 3p)
      printf '{"ok":true,"limits":[{"kind":"monthly_credits","usedPercent":%s,"resetsAt":%s}]}' "$pct" "$(awk -v t="$reset" "$ISO_AWK"'BEGIN { print iso(t) }')" ;;
    none) fail no-data "Kiro reports no monthly credits for this account." ;;
    several) fail bad-response "Kiro reported several credit balances for this account." ;;
    bonus) fail bonus-credits "Kiro counts bonus credits into this account's usage, so the plan's share cannot be read." ;;
    *) fail bad-response "The usage answer had no readable monthly credits." ;;
  esac
}

kiro_account() {
  find_cli kiro-cli >/dev/null || return 0
  db=$(kiro_db)
  limits=$(kiro_limits)
  token=
  printf '{"agent":"kiro","name":"kiro","folder":%s,"label":"Kiro","email":null,"organization":null,"keyId":null,"plan":null,"planType":null,"usage":%s}' \
    "$(json_str "$db")" "$limits"
}

KIMI_AUTH_AWK='
{
  s = $0; n = length(s); pos = 1; bad = 0
  pvalue("")
  ws()
  if (bad || pos <= n || T[""] != "o") { print "unreadable"; exit }
  e = ""
  if (T[".expires_at"] == "n" || (T[".expires_at"] == "s" && V[".expires_at"] ~ /^[0-9]+(\.[0-9]+)?$/)) e = int(V[".expires_at"])
  printf "%s\037%s\n", e, (T[".access_token"] == "s" ? V[".access_token"] : "")
}
'

KIMI_AWK='
function num(p) {
  if (T[p] == "n" || (T[p] == "s" && V[p] ~ /^-?[0-9]+(\.[0-9]+)?$/)) return V[p] + 0
  return ""
}
function stamp(p) {
  if (T[p] != "s" || V[p] !~ /^[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9:.]+(Z|[-+][0-9][0-9]:[0-9][0-9])$/) return "null"
  return q(p)
}
function counted(p,   limit, used, rest) {
  limit = num(p ".limit")
  if (limit == "" || limit <= 0) return ""
  if ((p ".used") in T) used = num(p ".used")
  else { rest = num(p ".remaining"); used = rest == "" ? "" : limit - rest }
  if (used == "" || used < 0) return ""
  return used * 100 / limit
}
function countReset(p) {
  if (stamp(p ".resetTime") != "null") return stamp(p ".resetTime")
  if (stamp(p ".reset_time") != "null") return stamp(p ".reset_time")
  if (stamp(p ".resetAt") != "null") return stamp(p ".resetAt")
  return stamp(p ".reset_at")
}
function pool(key, kind, cp,   p, r, pct, reset, c) {
  p = ".usages." key
  pct = ""
  if (T[p] == "o") {
    r = num(p ".used_ratio")
    if (r != "" && r >= 0 && r <= 1) { pct = r * 100; reset = stamp(p ".reset_time") }
  }
  if (cp != "" && T[cp] == "o") {
    c = counted(cp)
    if (c != "" && (pct == "" || (substr(countReset(cp), 1, 20) == substr(reset, 1, 20) && c > pct))) {
      if (pct == "" && T[p] == "o") return
      pct = c; reset = countReset(cp)
    }
  }
  if (pct == "") return
  out = out (out == "" ? "" : ",") sprintf("{\"kind\":\"%s\",\"usedPercent\":%s,\"resetsAt\":%s}", kind, pct, reset)
}
{
  s = $0; n = length(s); pos = 1; bad = 0; out = ""
  pvalue("")
  ws()
  if (bad || pos <= n || T[""] != "o") exit
  level = V[".user.membership.level"]
  sub(/^LEVEL_/, "", level)
  printf "%s\n", level
  rolling = ""
  if (T[".limits"] == "a")
    for (i = 0; i < N[".limits"]; i++)
      if (num(".limits." i ".window.duration") == 300 && V[".limits." i ".window.timeUnit"] == "TIME_UNIT_MINUTE") { rolling = ".limits." i ".detail"; break }
  pool("limit_5h", "rolling", rolling)
  pool("limit_7d", "weekly", ".usage")
  pool("limit_month_total", "monthly", "")
  if (out == "") printf "{\"ok\":false,\"error\":\"no-data\",\"message\":\"Kimi reports no usage windows for this account.\"}"
  else printf "{\"ok\":true,\"limits\":[%s]}", out
}
'

kimi_plan() {
  [ -n "$1" ] || return 0
  plan_label "$(lower "$1" | tr '_' ' ')"
}

kimi_limits() {
  if [ -z "$token" ]; then
    fail not-signed-in "The Kimi CLI is not signed in on this machine. Sign in with kimi."
    return 0
  fi
  if [ -n "$expires" ] && [ "$expires" -le $(($(date +%s) + 60)) ]; then
    token=
    printf '{"ok":false,"error":"idle","message":%s,"expiredAt":%s}' \
      "$(json_str "The Kimi CLI's sign-in lasts about 15 minutes and has expired. The Kimi CLI renews it the next time it runs.")" "$((expires * 1000))"
    return 0
  fi
  if ! command -v curl >/dev/null 2>&1; then
    token=
    fail no-curl "curl is not installed on this machine."
    return 0
  fi
  device=
  [ -f "$home/device_id" ] && device=$(tr -d '\n\r' < "$home/device_id" | tr -cd 'A-Za-z0-9-')
  platform=Linux
  [ "$(uname -s)" = Darwin ] && platform=macOS
  resp=$({
    printf 'Authorization: Bearer %s\n' "$token"
    [ -n "$device" ] && printf 'X-Msh-Device-Id: %s\n' "$device"
  } | curl -sS -i --suppress-connect-headers --connect-timeout 5 -m 10 -H @- -H 'Accept: application/json' -H 'User-Agent: herdr-usage-mod' -H "X-Msh-Platform: $platform" "$KIMI_USAGE_URL" 2>&1)
  rc=$?
  token=
  if [ "$rc" -ne 0 ]; then
    fail network "The usage request failed: $(printf '%s' "$resp" | tail -n 1)"
    return 0
  fi
  split_response
  case $code in
    200) ;;
    401|403) fail token-rejected "Kimi rejected the sign-in (HTTP $code). Run kimi to renew it, or sign in again."; return 0 ;;
    429) rate_limited Kimi; return 0 ;;
    '') fail bad-response "The usage answer had no HTTP status line."; return 0 ;;
    *) fail http-error "The usage request returned HTTP $code."; return 0 ;;
  esac
  out=$(printf '%s' "$body" | tr -d '\n' | awk "$JSON_AWK$KIMI_AWK")
  case $out in
    *"$NL"?*) printf '%s' "$out" ;;
    *) fail bad-response "The usage answer had no readable Kimi usage." ;;
  esac
}

kimi_account() {
  find_cli kimi >/dev/null || return 0
  home=${KIMI_CODE_HOME%/}
  [ -n "$home" ] || home=$HOME/.kimi-code
  file=$home/credentials/kimi-code.json
  found=
  [ -f "$file" ] && found=$(tr -d '\n\r' < "$file" 2>/dev/null | awk "$JSON_AWK$KIMI_AUTH_AWK")
  if [ "$found" = unreadable ]; then
    found=
    printf '{"agent":"kimi","name":"kimi","folder":%s,"label":"Kimi","email":null,"organization":null,"keyId":null,"plan":null,"planType":null,"usage":%s}' \
      "$(json_str "$home")" "$(fail credentials-unreadable "The stored Kimi sign-in is in a form the probe does not know.")"
    return 0
  fi
  us=$(printf '\037')
  printf '%s\n' "$found" | {
    IFS=$us read -r expires token
    out=$(kimi_limits)
    token=
    case $out in
      *"$NL"*) plan_type=${out%%"$NL"*}; limits=${out#*"$NL"} ;;
      *) plan_type=; limits=$out ;;
    esac
    printf '{"agent":"kimi","name":"kimi","folder":%s,"label":"Kimi","email":null,"organization":null,"keyId":null,"plan":%s,"planType":%s,"usage":%s}' \
      "$(json_str "$home")" "$(json_str_or_null "$(kimi_plan "$plan_type")")" "$(json_str_or_null "$(lower "$plan_type")")" "$limits"
  }
  found=
}

account=$(opencode_accounts)
[ -n "$account" ] && accounts="$accounts${accounts:+,}$account"
account=$(cursor_account)
[ -n "$account" ] && accounts="$accounts${accounts:+,}$account"
account=$(copilot_accounts)
[ -n "$account" ] && accounts="$accounts${accounts:+,}$account"
account=$(grok_account)
[ -n "$account" ] && accounts="$accounts${accounts:+,}$account"
account=$(kiro_account)
[ -n "$account" ] && accounts="$accounts${accounts:+,}$account"
account=$(kimi_account)
[ -n "$account" ] && accounts="$accounts${accounts:+,}$account"
account=$(pi_accounts)
[ -n "$account" ] && accounts="$accounts${accounts:+,}$account"

printf '{"version":1,"machine":{"host":%s,"os":%s},"generatedAt":"%s","accounts":[%s]}\n' \
  "$(json_str "$(uname -n)")" "$(json_str "$(uname -s)")" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$accounts"
