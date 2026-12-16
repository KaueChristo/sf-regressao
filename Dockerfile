# A versão da imagem precisa ser a mesma do @playwright/test no package.json
FROM mcr.microsoft.com/playwright:v1.66.0-noble

ENV TZ=America/Sao_Paulo \
    SF_AUTOUPDATE_DISABLE=true \
    SF_DISABLE_TELEMETRY=true \
    NODE_ENV=production

WORKDIR /app
RUN npm install -g @salesforce/cli

COPY package.json package-lock.json ./
RUN npm ci --include=dev

COPY . .
RUN chmod +x docker/entrypoint.sh

EXPOSE 8787
CMD ["./docker/entrypoint.sh"]
