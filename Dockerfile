FROM node:22-alpine

WORKDIR /app

COPY package.json server.js ./
COPY public ./public
COPY data/posts.json data/settings.json ./seed-data/

RUN mkdir -p /app/data/uploads && \
    cp -n /app/seed-data/posts.json /app/data/posts.json && \
    cp -n /app/seed-data/settings.json /app/data/settings.json

ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0
ENV AJAX_DATA_DIR=/app/data

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${PORT}/healthz || exit 1

CMD ["sh", "-c", "mkdir -p \"$AJAX_DATA_DIR/uploads\" && [ -f \"$AJAX_DATA_DIR/posts.json\" ] || cp /app/seed-data/posts.json \"$AJAX_DATA_DIR/posts.json\"; [ -f \"$AJAX_DATA_DIR/settings.json\" ] || cp /app/seed-data/settings.json \"$AJAX_DATA_DIR/settings.json\"; exec node server.js"]
