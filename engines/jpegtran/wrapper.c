/* Lossless JPEG optimisation: the core of MozJPEG's jpegtran -copy all, on memory buffers.
   Only the DCT coefficients are re-coded, so every decoded pixel stays the same. */
#include <stdio.h>
#include <stdlib.h>
#include <setjmp.h>
#include "jpeglib.h"
#include "transupp.h"
#include <emscripten.h>

struct err { struct jpeg_error_mgr pub; jmp_buf jb; long warnings; };
static char message[JMSG_LENGTH_MAX];
static unsigned char *out; static unsigned long out_len;

static void on_error(j_common_ptr c) { (*c->err->format_message)(c, message); longjmp(((struct err *)c->err)->jb, 1); }
static void on_output(j_common_ptr c) { (void)c; }
/* Keeps the first warning, which says what is wrong with a damaged source. */
static void on_message(j_common_ptr c, int level) {
  if (level >= 0) return;
  if (!c->err->num_warnings++) (*c->err->format_message)(c, message);
}

EMSCRIPTEN_KEEPALIVE unsigned char *jt_output(void) { return out; }
EMSCRIPTEN_KEEPALIVE unsigned long jt_length(void) { return out_len; }
EMSCRIPTEN_KEEPALIVE const char *jt_message(void) { return message; }

/* Returns 0 on success, 1 on an error, 2 if the source was damaged (never rewrite those). */
EMSCRIPTEN_KEEPALIVE int jt_run(const unsigned char *in, unsigned long len, int progressive) {
  static struct jpeg_decompress_struct src; static struct jpeg_compress_struct dst;
  static struct err se, de;
  free(out); out = NULL; out_len = 0; message[0] = 0;
  src.err = jpeg_std_error(&se.pub); se.pub.error_exit = on_error; se.pub.output_message = on_output; se.pub.emit_message = on_message;
  dst.err = jpeg_std_error(&de.pub); de.pub.error_exit = on_error; de.pub.output_message = on_output;
  if (setjmp(se.jb) || setjmp(de.jb)) { jpeg_destroy_compress(&dst); jpeg_destroy_decompress(&src); return 1; }
  jpeg_create_decompress(&src); jpeg_create_compress(&dst);
  jpeg_mem_src(&src, in, len);
  jcopy_markers_setup(&src, JCOPYOPT_ALL);
  jpeg_read_header(&src, TRUE);
  jvirt_barray_ptr *co = jpeg_read_coefficients(&src);
  jpeg_copy_critical_parameters(&src, &dst);
  dst.optimize_coding = TRUE;
  if (progressive) { jpeg_c_set_bool_param(&dst, JBOOLEAN_OPTIMIZE_SCANS, TRUE); jpeg_simple_progression(&dst); }
  else { jpeg_c_set_bool_param(&dst, JBOOLEAN_OPTIMIZE_SCANS, FALSE); dst.scan_info = NULL; dst.num_scans = 0; }
  jpeg_mem_dest(&dst, &out, &out_len);
  jpeg_write_coefficients(&dst, co);
  jcopy_markers_execute(&src, &dst, JCOPYOPT_ALL);
  jpeg_finish_compress(&dst); jpeg_finish_decompress(&src);
  long w = se.pub.num_warnings;
  jpeg_destroy_compress(&dst); jpeg_destroy_decompress(&src);
  return w ? 2 : 0;
}
