#!/bin/sh
# Autentica na sandbox por JWT (sem navegador, sem MFA) e sobe o servidor.
set -e

: "${SF_CLIENT_ID:?Defina SF_CLIENT_ID (Consumer Key do app de integração)}"
: "${SF_USERNAME:?Defina SF_USERNAME (usuário de integração da sandbox)}"

sf org login jwt \
  --client-id "$SF_CLIENT_ID" \
  --jwt-key-file "${SF_JWT_KEY_FILE:-/app/secrets/server.key}" \
  --username "$SF_USERNAME" \
  --instance-url "${SF_INSTANCE_URL:-https://test.salesforce.com}" \
  --alias "${SF_ORG:-qa}"

exec node webhook/server.js
