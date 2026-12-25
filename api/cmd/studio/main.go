// Independent creation service. No legacy config.Load or repository.DB call.
package main

import (
	"context"
	"github.com/joho/godotenv"
	"github.com/tigerowo/infinite-canvas/internal/studio"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
)

func main() {
	if path := os.Getenv("STUDIO_ENV_FILE"); path != "" {
		if err := godotenv.Load(path); err != nil {
			log.Fatal("cannot load explicit studio config")
		}
	}
	db, err := studio.Open(os.Getenv("STUDIO_DATABASE_DSN"))
	if err != nil {
		log.Fatal(err)
	}
	s := &studio.Server{DB: db, Model: studio.HTTPModel{BaseURL: os.Getenv("STUDIO_MODEL_BASE_URL"), Key: os.Getenv("STUDIO_MODEL_KEY"), Name: os.Getenv("STUDIO_MODEL_NAME")}, Media: studio.HTTPMedia{BaseURL: os.Getenv("STUDIO_MEDIA_BASE_URL"), Key: os.Getenv("STUDIO_MEDIA_KEY")}}
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	go s.Work(ctx)
	bind := os.Getenv("STUDIO_BIND")
	if bind == "" {
		bind = "127.0.0.1:7413"
	}
	server := &http.Server{Addr: bind, Handler: s.Handler(), ReadHeaderTimeout: 10 * time.Second, ReadTimeout: 30 * time.Second, WriteTimeout: 30 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 1 << 20}
	go func() {
		<-ctx.Done()
		shutdown, c := context.WithTimeout(context.Background(), 10*time.Second)
		defer c()
		_ = server.Shutdown(shutdown)
	}()
	log.Printf("studio server listening on %s; isolated database %s", bind, studio.DatabaseName)
	if err := server.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		log.Fatal(err)
	}
}
