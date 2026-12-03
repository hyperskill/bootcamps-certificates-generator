FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY app.js ./
COPY controllers ./controllers
COPY middleware ./middleware
COPY public ./public
COPY routes ./routes
COPY templates ./templates
COPY utils ./utils
ENV NODE_ENV=production
ENV UPLOADS_DIR=/tmp
USER node
EXPOSE 3000
CMD ["node", "app.js"]
