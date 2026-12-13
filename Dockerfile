FROM node:22-alpine
WORKDIR /app
COPY package.json server.mjs ./
COPY lib ./lib
COPY public ./public
ENV PORT=4173
EXPOSE 4173
CMD ["node", "server.mjs"]
