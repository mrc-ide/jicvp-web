# Compile an odin2 model to JavaScript exactly as odin.api's POST /compile2 does
# (odin.api @3c975e4, R/api.R model_compile2 + R/odin.R odin2_js_validate),
# without docker. Requires odin2 from mrc-ide/odin2@52a037f (branch odin2-js-wip).
# Usage: Rscript compile_js.R model.R out_model.json
args <- commandArgs(TRUE)
src <- args[[1]]; dest <- args[[2]]
code <- readLines(src)
stopifnot(packageVersion("odin2") >= "0.3.47")
# 1. validate (metadata: parameters, variables, time type) -- odin2_js_validate()
res <- odin2::odin_validate(code, "text", check_bounds = FALSE)
if (!res$success) {
  stop("odin_validate failed: ", conditionMessage(res$error))
}
# 2. generate JS -- odin2::odin_show_js(); odin.api appends "odin_system;" so eval() returns the object
js <- odin2::odin_show_js(code, "text", check_bounds = FALSE)
generator <- paste(c(js, "odin_system;"), collapse = "\n")
meta <- res$result
out <- list(valid = TRUE, metadata = meta, model = generator)
# odin.api's JSON: metadata$time is a scalar; model is a string
jsonlite::write_json(out, dest, auto_unbox = TRUE, digits = NA, pretty = FALSE, null = "null")
cat(sprintf("wrote %s: %d chars of JavaScript; time = %s; %d parameters, %d variables\n",
  dest, nchar(generator), meta$time, NROW(meta$parameters), NROW(meta$variables)))
