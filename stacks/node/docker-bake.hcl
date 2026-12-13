variable "IMAGE_PREFIX" {
}

variable "STACK_ID" {
  default = "heroku-26"
}

variable "BASE_IMAGE" {
  default = "ubuntu.azurecr.io/ubuntu:26.04"
}

variable "NODE_VERSION" {
}

variable "RELEASE_TAG" {
}

variable "PLATFORMS" {
  type = list(string)
}

group "stack" {
  targets = [
    "stack-node-build",
    "stack-node-run",
  ]
}

variable "HEROKU_BASE_IMAGES_CONTEXT" {
  default = "https://github.com/heroku/base-images.git#main"
}

target "stack-node-build" {
  context = "."
  dockerfile = "stacks/heroku/build.Dockerfile"
  contexts = {
    heroku = HEROKU_BASE_IMAGES_CONTEXT
    run_image = "target:stack-node-run"
  }
  args = {
    NODE_VERSION = NODE_VERSION
  }
  pull = true
  platforms = PLATFORMS
  tags = ["${IMAGE_PREFIX}/stack-node:build-${RELEASE_TAG}"]
}

target "stack-node-run" {
  context = "."
  dockerfile = "stacks/heroku/run.Dockerfile"
  contexts = {
    heroku = HEROKU_BASE_IMAGES_CONTEXT
  }
  args = {
    UBUNTU_IMAGE = BASE_IMAGE
  }
  pull = true
  platforms = PLATFORMS
  tags = ["${IMAGE_PREFIX}/stack-node:run-${RELEASE_TAG}"]
}
