fn main() {
    println!("cargo:rerun-if-changed=../dist"); // the page is embedded in the program
}
