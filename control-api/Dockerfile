FROM golang:1.22-alpine AS builder
WORKDIR /src
COPY go.mod main.go ./
RUN CGO_ENABLED=0 go build -o /control-api .

FROM alpine:3.20
RUN apk add --no-cache sqlite
COPY --from=builder /control-api /control-api
ENTRYPOINT ["/control-api"]
