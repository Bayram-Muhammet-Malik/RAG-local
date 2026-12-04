#!/bin/sh
MARK=/var/www/html/.setup-done
[ -f "$MARK" ] && exit 0

echo "[setup] attente de Keycloak..."
i=0
until wget -q -O /dev/null http://auth.bourg.local/realms/bourg/.well-known/openid-configuration; do
  i=$((i+1)); [ "$i" -gt 120 ] && echo "[setup] Keycloak injoignable, abandon" && exit 0
  sleep 3
done

cat > /tmp/oidc-setup.sh <<'EOF'
set -e
cd /var/www/html
php occ app:install user_oidc || php occ app:enable user_oidc
php occ config:system:set allow_local_remote_servers --value=true --type=boolean
php occ user_oidc:provider keycloak \
  --clientid=nextcloud \
  --clientsecret="$OIDC_CLIENT_SECRET" \
  --discoveryuri="http://auth.bourg.local/realms/bourg/.well-known/openid-configuration" \
  --scope="openid email profile" \
  --mapping-uid=preferred_username \
  --unique-uid=0
export OC_PASS="$AI_PASSWORD"
php occ user:add --password-from-env --display-name="AI Bot" ai-bot || true
EOF

if su -p -s /bin/sh www-data -c "sh /tmp/oidc-setup.sh"; then
  touch "$MARK"
  echo "[setup] SSO et utilisateur ai-bot configurés"
else
  echo "[setup] ECHEC, voir les erreurs ci-dessus"
fi
exit 0